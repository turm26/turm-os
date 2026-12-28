import { and, asc, count, eq, gte, inArray, isNotNull, lt, lte } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "@/db/client";
import * as t from "@/db/schema";
import { MAX_CAPTURE_CHARS } from "@/domain/capture";
import { DEFAULT_MEET_SENDERS, addressesIn, buildWatchlist, captureBody, gmailQueries, headerOf, isCopied, matchClients, notesDocId, threadKeyOf, type GmailMessage, type Watchlist } from "@/domain/mail";
import { UserError, perform, uuidSchema, type Actor } from "./core";
import * as google from "./google";
import { seal, unseal } from "./token-vault";

/** Casillas de Gmail: conexión, revisión periódica y paso de los mails de clientes a la Captura. */

export const SYNC_MINUTES = 5;
/** Cada revisión vuelve un poco atrás por si un mail tardó en aparecer; los ya vistos se saltean. */
const OVERLAP_MS = 2 * 3_600_000;
const SEEN_DAYS = 30;

type Account = typeof t.mailAccounts.$inferSelect;

const meetSenders = () => {
  const custom = addressesIn(process.env.MEET_NOTES_SENDERS ?? "");
  return custom.length ? custom : DEFAULT_MEET_SENDERS;
};

/** Qué dominios se vigilan ahora, según las fichas de clientes. */
export async function currentWatchlist(db: Db): Promise<Watchlist> {
  const [clients, accounts, users, team] = await Promise.all([
    db.select({ id: t.clients.id, name: t.clients.name, domains: t.clients.domains, contact: t.clients.contact, active: t.clients.active, internal: t.clients.internal }).from(t.clients).orderBy(asc(t.clients.name)),
    db.select({ email: t.mailAccounts.email }).from(t.mailAccounts),
    db.select({ email: t.users.email }).from(t.users),
    db.select({ email: t.team.email }).from(t.team),
  ]);
  return buildWatchlist(clients, [...accounts, ...users, ...team].flatMap((row) => row.email ?? []));
}

// --- Conexión (por ahora, solo el propietario) ---

/** Guarda el permiso que dio Google. Reconectar la misma casilla sigue desde donde había quedado. */
export const connectMailbox = (db: Db, actor: Actor, input: { email: string; refreshToken: string }) =>
  perform(db, actor, { ownerOnly: true, input, schema: z.object({ email: z.email("Casilla inválida").toLowerCase(), refreshToken: z.string().min(1) }) }, async (tx, data, log) => {
    const [existing] = await tx.select().from(t.mailAccounts).where(eq(t.mailAccounts.email, data.email));
    if (existing && existing.userId !== actor.id) throw new UserError("Esa casilla ya la conectó otra persona");
    const fresh = { refreshTokenEnc: seal(data.refreshToken, data.email), needsReconnect: false, lastError: null, nextSyncAt: new Date() };
    if (existing) await tx.update(t.mailAccounts).set(fresh).where(eq(t.mailAccounts.id, existing.id));
    else await tx.insert(t.mailAccounts).values({ userId: actor.id, email: data.email, ...fresh });
    await log("mail.connect", `${actor.name} ${existing ? "volvió a conectar" : "conectó"} la casilla ${data.email} en modo solo lectura`);
    return { email: data.email };
  });

/** Borra el permiso de la base y lo anula en Google. Lo ya capturado queda. */
export async function disconnectMailbox(db: Db, actor: Actor, input: unknown) {
  const result = await perform(db, actor, { ownerOnly: true, input, schema: z.object({ accountId: uuidSchema }) }, async (tx, data, log) => {
    const [account] = await tx.delete(t.mailAccounts).where(eq(t.mailAccounts.id, data.accountId)).returning();
    if (!account) throw new UserError("Esa casilla ya no está conectada");
    await log("mail.disconnect", `${actor.name} desconectó la casilla ${account.email}`);
    return account;
  });
  if (!result.ok) return result;
  const revoked = await (async () => google.revokeToken(unseal(result.value.refreshTokenEnc, result.value.email)))().catch(() => false);
  return { ok: true as const, value: { revoked } };
}

export const syncMailboxNow = (db: Db, actor: Actor, input: unknown) =>
  perform(db, actor, { ownerOnly: true, input, schema: z.object({ accountId: uuidSchema }) }, async (tx, data) => {
    const updated = await tx.update(t.mailAccounts).set({ nextSyncAt: new Date() }).where(eq(t.mailAccounts.id, data.accountId)).returning({ id: t.mailAccounts.id });
    if (!updated.length) throw new UserError("Esa casilla ya no está conectada");
    return null;
  });

/** Casillas para la página de Correo. El permiso cifrado no sale de acá. */
export async function mailboxList(db: Db) {
  const since = new Date(Date.now() - 7 * 86_400_000);
  const [accounts, captured] = await Promise.all([
    db
      .select({
        id: t.mailAccounts.id,
        email: t.mailAccounts.email,
        userName: t.users.name,
        needsReconnect: t.mailAccounts.needsReconnect,
        lastError: t.mailAccounts.lastError,
        connectedAt: t.mailAccounts.connectedAt,
        lastSyncAt: t.mailAccounts.lastSyncAt,
      })
      .from(t.mailAccounts)
      .innerJoin(t.users, eq(t.mailAccounts.userId, t.users.id))
      .orderBy(asc(t.mailAccounts.connectedAt)),
    db.select({ mailbox: t.captures.mailbox, n: count() }).from(t.captures).where(and(isNotNull(t.captures.mailbox), gte(t.captures.createdAt, since))).groupBy(t.captures.mailbox),
  ]);
  return accounts.map((account) => ({ ...account, lastWeek: captured.find((row) => row.mailbox === account.email)?.n ?? 0 }));
}

// --- Revisión periódica (worker) ---

/** Convierte un mail en una captura, o null si no es de un cliente ni unas notas de reunión. */
export function toCapture(message: GmailMessage, account: Pick<Account, "email" | "userId">, watchlist: Watchlist, senders: string[], own: string[] = [account.email]): typeof t.captures.$inferInsert | null {
  if (message.labelIds?.some((label) => label === "DRAFT" || label === "SPAM" || label === "TRASH")) return null;
  const header = (name: string) => headerOf(message.payload, name);
  const from = addressesIn(header("From"))[0];
  if (!from) return null;
  const subject = header("Subject").trim().slice(0, 300);
  const receivedAt = message.internalDate ? new Date(Number(message.internalDate)) : new Date();
  const common = { subject, mailbox: account.email, createdById: account.userId, receivedAt };
  const gmailUrl = `https://mail.google.com/mail/?authuser=${encodeURIComponent(account.email)}#all/${message.threadId}`;

  if (senders.includes(from)) {
    const body = captureBody(message, subject, "");
    if (!body) return null;
    const docId = notesDocId(message);
    return {
      ...common,
      source: "meet",
      body: body.slice(0, MAX_CAPTURE_CHARS),
      externalId: docId ? `meet:${docId}` : `gmail:${account.email}:${message.id}`,
      sourceUrl: docId ? `https://docs.google.com/document/d/${docId}` : gmailUrl,
    };
  }

  const recipients = [header("To"), header("Cc")].filter(Boolean).join(", ");
  const match = matchClients(from, addressesIn(recipients), watchlist);
  if (!match.related) return null;
  const body = captureBody(message, subject, recipients);
  if (!body) return null;
  const messageId = header("Message-ID").trim();
  return {
    ...common,
    source: "gmail",
    body: body.slice(0, MAX_CAPTURE_CHARS),
    fromAddress: header("From").slice(0, 300),
    clientId: match.clientId,
    copied: isCopied(from, addressesIn(header("To")), addressesIn(header("Cc")), own),
    // El mismo mail recibido en dos casillas comparte Message-ID: entra una sola vez.
    externalId: messageId ? `mail:${messageId}` : `gmail:${account.email}:${message.id}`,
    threadKey: threadKeyOf(message),
    sourceUrl: gmailUrl,
  };
}

async function syncAccount(db: Db, account: Account, watchlist: Watchlist): Promise<number> {
  const startedAt = new Date();
  const since = new Date(Math.max(account.connectedAt.getTime(), (account.lastSyncAt?.getTime() ?? 0) - OVERLAP_MS));
  const senders = meetSenders();
  const own = (await db.select({ email: t.mailAccounts.email }).from(t.mailAccounts).where(eq(t.mailAccounts.userId, account.userId))).map((row) => row.email);
  const accessToken = await google.accessTokenFor(unseal(account.refreshTokenEnc, account.email));

  const found = new Set<string>();
  for (const query of gmailQueries(watchlist, senders, since)) for (const id of await google.searchMessages(accessToken, query)) found.add(id);
  const seen = found.size
    ? await db.select({ id: t.mailSeen.messageId }).from(t.mailSeen).where(and(eq(t.mailSeen.accountId, account.id), inArray(t.mailSeen.messageId, [...found])))
    : [];
  for (const row of seen) found.delete(row.id);

  const messages: GmailMessage[] = [];
  for (const id of found) {
    const message = await google.readMessage(accessToken, id);
    if (message) messages.push(message);
  }
  // Del más viejo al más nuevo: así la IA sabe qué se propuso antes en la misma conversación.
  messages.sort((a, b) => Number(a.internalDate ?? 0) - Number(b.internalDate ?? 0));

  let captured = 0;
  for (const message of messages) {
    // Gmail filtra por segundo y por día según el caso: nada anterior a la conexión entra.
    const capture = Number(message.internalDate ?? 0) < account.connectedAt.getTime() - 1000 ? null : toCapture(message, account, watchlist, senders, own);
    await db.transaction(async (tx) => {
      if (capture) captured += (await tx.insert(t.captures).values({ ...capture, nextAttemptAt: new Date() }).onConflictDoNothing({ target: t.captures.externalId }).returning({ id: t.captures.id })).length;
      await tx.insert(t.mailSeen).values({ accountId: account.id, messageId: message.id }).onConflictDoNothing();
    });
  }
  await db.update(t.mailAccounts).set({ lastSyncAt: startedAt, lastError: null }).where(eq(t.mailAccounts.id, account.id));
  await db.delete(t.mailSeen).where(and(eq(t.mailSeen.accountId, account.id), lt(t.mailSeen.seenAt, new Date(Date.now() - SEEN_DAYS * 86_400_000))));
  return captured;
}

/** Revisa las casillas a las que les toca. Que falle una no frena a las demás. */
export async function syncDueMailboxes(db: Db): Promise<number> {
  const now = new Date();
  const due = await db
    .update(t.mailAccounts)
    .set({ nextSyncAt: new Date(now.getTime() + SYNC_MINUTES * 60_000) })
    .where(and(lte(t.mailAccounts.nextSyncAt, now), eq(t.mailAccounts.needsReconnect, false)))
    .returning();
  if (!due.length) return 0;
  const watchlist = await currentWatchlist(db);
  let captured = 0;
  for (const account of due) {
    try {
      captured += await syncAccount(db, account, watchlist);
    } catch (error) {
      const message = (error as Error).message || "Error desconocido";
      console.error("Fallo al revisar una casilla:", message);
      await db
        .update(t.mailAccounts)
        .set({ lastError: message.slice(0, 300), needsReconnect: error instanceof google.ReconnectError })
        // Si mientras tanto se volvió a conectar, este fallo ya no corresponde.
        .where(and(eq(t.mailAccounts.id, account.id), eq(t.mailAccounts.refreshTokenEnc, account.refreshTokenEnc)));
    }
  }
  return captured;
}

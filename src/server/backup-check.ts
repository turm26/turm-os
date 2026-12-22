import { readFile } from "node:fs/promises";
import path from "node:path";
import { count, max } from "drizzle-orm";
import type { Db } from "@/db/client";
import * as t from "@/db/schema";
import { unseal } from "./token-vault";

const STALE_AFTER_MS = 2 * 86_400_000;

export type OffsiteStatus = { state: "off" | "ok" | "stale" | "never"; lastAt: Date | null };

/** Último envío de la copia externa. Lo anota scripts/offsite-backup.sh; sin OFFSITE_STATUS_DIR (desarrollo) no se controla. */
export async function offsiteStatus(dir = process.env.OFFSITE_STATUS_DIR, now = Date.now()): Promise<OffsiteStatus> {
  if (!dir) return { state: "off", lastAt: null };
  const text = await readFile(path.join(dir, "ultimo-envio"), "utf8").catch(() => "");
  const lastAt = new Date(text.trim());
  if (Number.isNaN(lastAt.getTime())) return { state: "never", lastAt: null };
  return { state: now - lastAt.getTime() > STALE_AFTER_MS ? "stale" : "ok", lastAt };
}

/** Revisa una base recién restaurada: que tenga con qué entrar y que la clave guardada abra los permisos de Gmail. */
export async function checkRestored(db: Db) {
  const n = async (table: typeof t.users | typeof t.clients | typeof t.brands | typeof t.notes | typeof t.decisions | typeof t.captures) => (await db.select({ n: count() }).from(table))[0]!.n;
  const counts = {
    Accesos: await n(t.users),
    Clientes: await n(t.clients),
    Marcas: await n(t.brands),
    Reuniones: await n(t.notes),
    Decisiones: await n(t.decisions),
    Capturas: await n(t.captures),
  };
  const [last] = await db.select({ at: max(t.activity.createdAt) }).from(t.activity);
  const mailboxes = (await db.select({ email: t.mailAccounts.email, sealed: t.mailAccounts.refreshTokenEnc }).from(t.mailAccounts)).map(({ email, sealed }) => {
    try {
      unseal(sealed, email);
      return { email, opens: true };
    } catch {
      return { email, opens: false };
    }
  });
  return { counts, lastActivity: last?.at ?? null, mailboxes, ok: counts.Accesos > 0 && mailboxes.every((mailbox) => mailbox.opens) };
}

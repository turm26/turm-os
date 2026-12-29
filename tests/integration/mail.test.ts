import { eq, sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as t from "@/db/schema";
import type { CaptureText } from "@/domain/capture";
import type { Extractor } from "@/server/capture-ai";
import { processPendingCaptures } from "@/server/capture";
import { connectMailbox, disconnectMailbox, mailboxList, syncDueMailboxes, syncMailboxNow } from "@/server/mail";
import * as ops from "@/server/ops";
import { captureInbox, dashboard } from "@/server/queries";
import { fakeGoogle, type FakeMail } from "../helpers/fake-google";
import { freshWorld, must } from "../helpers/world";

const LUCAS = "lucas@turm.com.ar";
const INFO = "info@turm.com.ar";
let world: Awaited<ReturnType<typeof freshWorld>>;

beforeEach(async () => {
  world = await freshWorld();
  Object.assign(process.env, { MAIL_TOKEN_KEY: "ab".repeat(32), GOOGLE_CLIENT_ID: "id", GOOGLE_CLIENT_SECRET: "secreto" });
});
afterEach(() => vi.unstubAllGlobals());

const connect = (email: string) => connectMailbox(world.db, world.ownerActor, { email, refreshToken: `r:${email}` });
const dueNow = () => world.db.update(t.mailAccounts).set({ nextSyncAt: new Date(0) });
const addClient = async (name: string, domains: string) => must(await ops.createClient(world.db, world.ownerActor, { name, domains })).clientId;

const nothing: Extractor = async () => ({ output: { client_key: null, resolved: [], items: [] }, model: "x", inputTokens: 1, outputTokens: 1 });
const oneTask =
  (title: string, seen: CaptureText[] = []): Extractor =>
  async (_context, capture) => {
    seen.push(capture);
    return { output: { client_key: null, resolved: [], items: [{ kind: "task", title, detail: "", quote: "", brand_key: null, service: null, concerns: "other", assignee_key: null, due_date: null }] }, model: "x", inputTokens: 1, outputTokens: 1 };
  };

describe("dos casillas de la misma persona", () => {
  it("trae lo de clientes de las dos, sin repetir un mail ni unas notas que estén en ambas", async () => {
    const { db } = world;
    const acme = await addClient("Acme", "acme.com");
    const shared: FakeMail = { id: "a1", from: "Ana <ana@acme.com>", to: `${LUCAS}, ${INFO}`, subject: "Campaña", text: "Pausen la campaña de Google", messageId: "<uno@acme.com>" };
    const notes = (id: string): FakeMail => ({ id, from: "Gemini <gemini-notes@google.com>", subject: "Notas: Acme", text: "Resumen de la reunión", html: '<a href="https://docs.google.com/document/d/1AbCdEfGhIjKlMnOpQrStUv/edit">Abrir</a>' });
    const google = fakeGoogle({
      [LUCAS]: [shared, notes("a2"), { id: "a3", from: "banco@banco.com", to: LUCAS, text: "Tu resumen" }],
      [INFO]: [{ ...shared, id: "b1" }, notes("b2"), { id: "b3", from: `Turm <${INFO}>`, to: "ana@acme.com", subject: "Presupuesto", text: "Mañana te lo mando", messageId: "<dos@turm>" }],
    });
    must(await connect(LUCAS));
    must(await connect(INFO));
    expect(await syncDueMailboxes(db)).toBe(3);

    const captures = await db.select().from(t.captures);
    expect(captures.map((row) => [row.source, row.subject, row.clientId]).sort()).toEqual([
      ["gmail", "Campaña", acme],
      ["gmail", "Presupuesto", acme],
      ["meet", "Notas: Acme", null],
    ]);
    expect(captures.find((row) => row.subject === "Presupuesto")!.mailbox).toBe(INFO);
    expect(captures.find((row) => row.source === "meet")!.sourceUrl).toBe("https://docs.google.com/document/d/1AbCdEfGhIjKlMnOpQrStUv");
    // El mail del banco ni siquiera se abrió.
    expect(google.read).not.toContain(`${LUCAS}:a3`);

    // La siguiente vuelta no relee nada, y antes de los 5 minutos no hay vuelta.
    const reads = google.read.length;
    expect(await syncDueMailboxes(db)).toBe(0);
    await dueNow();
    expect(await syncDueMailboxes(db)).toBe(0);
    expect(google.read).toHaveLength(reads);
  });

  it("entra el mail de un contacto con Gmail y ningún otro de gmail.com", async () => {
    const { db, ownerActor } = world;
    const nick = must(await ops.createClient(db, ownerActor, { name: "Nick", contact: "nicktours@gmail.com" })).clientId;
    const google = fakeGoogle({ [LUCAS]: [{ id: "a1", from: "Nick <NickTours@gmail.com>".toLowerCase(), text: "Cambiemos el banner", messageId: "<1@g>" }, { id: "a2", from: "amigo@gmail.com", to: LUCAS, text: "¿Asado?" }] });
    must(await connect(LUCAS));
    expect(await syncDueMailboxes(db)).toBe(1);
    expect((await db.select().from(t.captures))[0]).toMatchObject({ clientId: nick, source: "gmail" });
    expect(google.read).toEqual([`${LUCAS}:a1`]);
  });

  it("no entra nada anterior a la conexión", async () => {
    await addClient("Acme", "acme.com");
    fakeGoogle({ [LUCAS]: [{ id: "a1", from: "ana@acme.com", text: "Mail viejo", at: Date.now() - 86_400_000 }] });
    must(await connect(LUCAS));
    expect(await syncDueMailboxes(world.db)).toBe(0);
  });

  it("si falla una casilla la otra sigue; al reconectar retoma desde donde quedó", async () => {
    const { db } = world;
    await addClient("Acme", "acme.com");
    const google = fakeGoogle({ [LUCAS]: [{ id: "a1", from: "ana@acme.com", text: "Uno", messageId: "<1@a>" }], [INFO]: [{ id: "b1", from: "ana@acme.com", text: "Dos", messageId: "<2@a>" }] });
    must(await connect(LUCAS));
    must(await connect(INFO));
    google.revoked.add(LUCAS);
    google.down.add(INFO);
    expect(await syncDueMailboxes(db)).toBe(0);
    let boxes = await mailboxList(db);
    expect(boxes.map((box) => [box.email, box.needsReconnect, box.lastError])).toEqual([
      [LUCAS, true, "Google ya no acepta el permiso de esta casilla"],
      [INFO, false, "Gmail respondió 503"],
    ]);

    google.down.clear();
    await dueNow();
    expect(await syncDueMailboxes(db)).toBe(1);
    google.revoked.clear();
    must(await connect(LUCAS));
    expect(await syncDueMailboxes(db)).toBe(1);
    boxes = await mailboxList(db);
    expect(boxes.every((box) => !box.needsReconnect && !box.lastError && box.lastWeek === 1)).toBe(true);
  });

  it("guarda el permiso cifrado y al desconectar lo borra y lo anula en Google", async () => {
    const { db, ownerActor, memberActor } = world;
    const google = fakeGoogle({});
    must(await connect(LUCAS));
    const [account] = await db.select().from(t.mailAccounts);
    expect(account!.refreshTokenEnc).not.toContain(LUCAS);
    expect(await connectMailbox(db, memberActor, { email: "ana@turm.com.ar", refreshToken: "r:x" })).toMatchObject({ ok: false });
    expect(await syncMailboxNow(db, memberActor, { accountId: account!.id })).toMatchObject({ ok: false });
    expect(must(await disconnectMailbox(db, ownerActor, { accountId: account!.id }))).toEqual({ revoked: true });
    expect(google.revoked.has(LUCAS)).toBe(true);
    expect(await db.select().from(t.mailAccounts)).toHaveLength(0);
  });
});

describe("del mail a la bandeja", () => {
  it("en una respuesta, la IA sabe qué se propuso antes y qué es texto citado", async () => {
    const { db } = world;
    await addClient("Acme", "acme.com");
    const mails: FakeMail[] = [{ id: "a1", from: "ana@acme.com", to: LUCAS, subject: "Piezas", text: "Suban las piezas nuevas", messageId: "<1@a>" }];
    fakeGoogle({ [LUCAS]: mails });
    must(await connect(LUCAS));
    await syncDueMailboxes(db);
    await processPendingCaptures(oneTask("Subir piezas"), db);

    mails.push({ id: "a2", from: LUCAS, to: "ana@acme.com", subject: "Re: Piezas", text: "Mañana las subo\n\nEl mar, 22 dic 2026, Ana escribió:\n> Suban las piezas nuevas", messageId: "<2@t>", references: "<1@a>" });
    await dueNow();
    expect(await syncDueMailboxes(db)).toBe(1);
    const seen: CaptureText[] = [];
    await processPendingCaptures(oneTask("Otra", seen), db);
    expect(seen[0]!.alreadyProposed).toEqual(["Subir piezas"]);
    expect(seen[0]!.body).toMatch(/^Para: ana@acme.com\n\nMañana las subo\n\n\[Mensajes anteriores/);
  });

  it("avisa que una tarea pendiente parece resuelta, sin sacarla de la bandeja", async () => {
    const { db, ownerActor } = world;
    await addClient("Acme", "acme.com");
    const mails: FakeMail[] = [{ id: "a1", from: "ana@acme.com", to: LUCAS, subject: "Informe", text: "¿Nos pasan el acceso?", messageId: "<1@a>", at: Date.now() + 1000 }];
    fakeGoogle({ [LUCAS]: mails });
    must(await connect(LUCAS));
    await syncDueMailboxes(db);
    await processPendingCaptures(oneTask("Dar acceso al informe"), db);

    // Un mail más viejo que se procesa tarde no resuelve nada; el posterior, sí.
    const seen: CaptureText[] = [];
    const answers =
      (quote: string): Extractor =>
      async (_context, capture) => {
        seen.push(capture);
        return { output: { client_key: null, items: [], resolved: [{ key: "T1", quote }] }, model: "x", inputTokens: 1, outputTokens: 1 };
      };
    mails.push({ id: "a0", from: "ana@acme.com", to: LUCAS, subject: "Informe", text: "Ya está listo", messageId: "<0@a>", references: "<1@a>", at: Date.now() });
    await dueNow();
    await syncDueMailboxes(db);
    await processPendingCaptures(answers("Ya está listo"), db);
    expect(seen[0]!.open).toEqual([]);

    mails.push({ id: "a2", from: `Agustín <${INFO}>`, to: `ana@acme.com, ${LUCAS}`, subject: "Re: Informe", text: "Listo, ya tenés el acceso", messageId: "<2@t>", references: "<1@a>", at: Date.now() + 2000 });
    await dueNow();
    await syncDueMailboxes(db);
    await processPendingCaptures(answers("Listo, ya tenés el acceso"), db);
    expect(seen[1]!.open!.map((task) => task.title)).toEqual(["Dar acceso al informe"]);
    const item = (await captureInbox(db, ownerActor)).groups[0]!.items[0]!;
    expect(item).toMatchObject({ state: "proposed", resolvedQuote: "Listo, ya tenés el acceso", resolved: { fromAddress: `Agustín <${INFO}>` } });

    must(await ops.keepItem(db, ownerActor, { itemId: item.id }));
    expect((await captureInbox(db, ownerActor)).groups[0]!.items[0]!.resolvedQuote).toBeNull();
  });

  it("en copia, aparta lo que no le toca y deja para revisar lo que le piden", async () => {
    const { db, ownerActor, memberActor } = world;
    await addClient("Acme", "acme.com");
    const mails: FakeMail[] = [{ id: "a1", from: "ana@acme.com", to: "agus@turm.com.ar", cc: `Lucas <${LUCAS}>`, subject: "Piezas", text: "Agus, cambiá el banner. Lucas, pasanos el presupuesto", messageId: "<1@a>" }];
    fakeGoogle({ [LUCAS]: mails, [INFO]: [] });
    must(await connect(LUCAS));
    must(await connect(INFO));
    await syncDueMailboxes(db);
    const seen: CaptureText[] = [];
    const base = { kind: "task" as const, detail: "", quote: "", brand_key: null, service: null, assignee_key: null, due_date: null };
    const two: Extractor = async (_context, capture) => {
      seen.push(capture);
      return { output: { client_key: null, resolved: [], items: [{ ...base, title: "Cambiar el banner", concerns: "other" }, { ...base, title: "Pasar el presupuesto", concerns: "copied_reader" }] }, model: "x", inputTokens: 1, outputTokens: 1 };
    };
    await processPendingCaptures(two, db);
    expect(seen[0]!.copiedReader).toBe("Lucas");

    const inbox = await captureInbox(db, ownerActor);
    expect(inbox.groups.flatMap((group) => group.items.map((item) => item.title))).toEqual(["Pasar el presupuesto"]);
    expect(inbox.copied.map((item) => item.title)).toEqual(["Cambiar el banner"]);
    expect(inbox.reviewed).toHaveLength(0);
    expect((await dashboard(db, ownerActor)).proposed).toBe(1);
    expect((await captureInbox(db, memberActor)).copied).toHaveLength(0);
    must(await ops.restoreItem(db, ownerActor, { itemId: inbox.copied[0]!.id }));
    expect((await dashboard(db, ownerActor)).proposed).toBe(2);
    await db.update(t.captureItems).set({ state: "copied" }).where(eq(t.captureItems.id, inbox.copied[0]!.id));

    // Si después se lo piden directo, lo apartado no cuenta como ya propuesto.
    mails.push({ id: "a2", from: "ana@acme.com", to: LUCAS, subject: "Re: Piezas", text: "Lucas, ¿y el banner?", messageId: "<2@a>", references: "<1@a>" });
    await dueNow();
    await syncDueMailboxes(db);
    await processPendingCaptures(oneTask("Cambiar el banner", seen), db);
    expect(seen[1]).toMatchObject({ copiedReader: null, alreadyProposed: ["Pasar el presupuesto"] });
    expect((await dashboard(db, ownerActor)).proposed).toBe(2);
  });

  it("lo que el equipo le consulta al cliente no aparece, y la respuesta del cliente sí", async () => {
    const { db, ownerActor } = world;
    await addClient("Acme", "acme.com");
    const mails: FakeMail[] = [{ id: "a1", from: "Agustín <agus@turm.com.ar>", to: "belu@acme.com", cc: LUCAS, subject: "Re: Video", text: "Hola Belu, ¿les gustaría que sumemos un avatar?", messageId: "<1@t>" }];
    fakeGoogle({ [LUCAS]: mails });
    must(await connect(LUCAS));
    await syncDueMailboxes(db);
    const seen: CaptureText[] = [];
    const says =
      (title: string, concerns: "copied_reader" | "client_answer"): Extractor =>
      async (context, capture) => {
        const result = await oneTask(title, seen)(context, capture);
        return { ...result, output: { ...result.output, items: result.output.items.map((item) => ({ ...item, concerns })) } };
      };
    // Aunque la IA diga que es para Lucas, el mail no lo nombra.
    await processPendingCaptures(says("Responder las consultas de Belu", "copied_reader"), db);
    expect(seen[0]).toMatchObject({ fromTeam: true, copiedReader: "Lucas" });
    let inbox = await captureInbox(db, ownerActor);
    expect(inbox.groups).toHaveLength(0);
    expect(inbox.copied.map((item) => item.title)).toEqual(["Responder las consultas de Belu"]);

    mails.push({ id: "a2", from: "belu@acme.com", to: "agus@turm.com.ar", cc: LUCAS, subject: "Re: Video", text: "Sí, con avatar\n\nEl mar, 29 dic 2026, Agustín escribió:\n> ¿les gustaría que sumemos un avatar?", messageId: "<2@a>", references: "<1@t>" });
    await dueNow();
    await syncDueMailboxes(db);
    await processPendingCaptures(says("Sumar un avatar al video", "client_answer"), db);
    expect(seen[1]).toMatchObject({ fromTeam: false, copiedReader: "Lucas", alreadyProposed: [] });
    inbox = await captureInbox(db, ownerActor);
    expect(inbox.groups.flatMap((group) => group.items.map((item) => item.title))).toEqual(["Sumar un avatar al video"]);
  });

  it("si no hay nada para proponer no conserva el contenido", async () => {
    const { db } = world;
    await addClient("Acme", "acme.com");
    fakeGoogle({ [LUCAS]: [{ id: "a1", from: "ana@acme.com", text: "¡Gracias!", messageId: "<1@a>" }] });
    must(await connect(LUCAS));
    await syncDueMailboxes(db);
    await processPendingCaptures(nothing, db);
    expect((await db.select().from(t.captures))[0]).toMatchObject({ state: "done", body: "" });
  });

  it("lo que entró por el correo de Lucas no lo ve ni lo toca otro usuario", async () => {
    const { db, ownerActor, memberActor } = world;
    await addClient("Acme", "acme.com");
    fakeGoogle({ [LUCAS]: [{ id: "a1", from: "ana@acme.com", text: "Suban las piezas", messageId: "<1@a>" }] });
    must(await connect(LUCAS));
    await syncDueMailboxes(db);
    await processPendingCaptures(oneTask("Subir piezas"), db);
    const [item] = await db.select().from(t.captureItems);

    expect((await captureInbox(db, memberActor)).groups).toHaveLength(0);
    expect((await dashboard(db, memberActor)).proposed).toBe(0);
    expect(await ops.updateItem(db, memberActor, { itemId: item!.id, title: "x" })).toMatchObject({ ok: false });
    expect(must(await ops.discardItems(db, memberActor, { itemIds: [item!.id] }))).toEqual({ discarded: 0 });
    expect(await ops.discardCapture(db, memberActor, { captureId: item!.captureId })).toMatchObject({ ok: false });
    expect(await ops.markDone(db, memberActor, { itemId: item!.id })).toMatchObject({ ok: false });
    expect(await ops.approveItems(db, memberActor, { itemIds: [item!.id] })).toMatchObject({ ok: false });
    expect((await captureInbox(db, ownerActor)).groups).toHaveLength(1);
    expect(must(await ops.discardItems(db, ownerActor, { itemIds: [item!.id] }))).toEqual({ discarded: 1 });
    expect((await captureInbox(db, memberActor)).reviewed).toHaveLength(0);
    expect(await ops.restoreItem(db, memberActor, { itemId: item!.id })).toMatchObject({ ok: false });
    expect(await db.select({ n: sql`1` }).from(t.captureItems).where(eq(t.captureItems.state, "proposed"))).toHaveLength(0);
  });
});

import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as t from "@/db/schema";
import { MAX_TABLERO_ATTEMPTS } from "@/domain/capture";
import * as ops from "@/server/ops";
import { tasksForTablero } from "@/server/queries";
import { checkTableroLinks, sendQueuedTasks } from "@/server/tablero";
import { freshWorld, must } from "../helpers/world";

type Reply = { status: number; body: unknown } | "drop";
let world: Awaited<ReturnType<typeof freshWorld>>;
let server: Server;
let received: { authorization?: string; body: Record<string, unknown> }[];
let reply: Reply;

const created = (key = "HOG-12") => ({ status: 200, body: { ok: true, data: { key, url: `https://tablero.example/${key}`, created: true } } });

beforeEach(async () => {
  world = await freshWorld();
  received = [];
  reply = created();
  server = createServer((request, response) => {
    let raw = "";
    request.on("data", (chunk) => (raw += chunk));
    request.on("end", () => {
      received.push({ authorization: request.headers.authorization, body: raw ? JSON.parse(raw) : {} });
      if (reply === "drop") return request.socket.destroy();
      response.writeHead(reply.status, { "content-type": "application/json" }).end(typeof reply.body === "string" ? reply.body : JSON.stringify(reply.body));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  process.env.TABLERO_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  process.env.TABLERO_TOKEN = "clave-de-prueba";
});
afterEach(async () => {
  delete process.env.TABLERO_URL;
  delete process.env.TABLERO_TOKEN;
  await new Promise((resolve) => server.close(resolve));
});

/** Una propuesta lista para aprobar. */
async function proposal(options: { key?: string; email?: string; kind?: "task" | "decision" } = {}) {
  const { db, ownerActor: actor } = world;
  const teamId = must(await ops.createTeamMember(db, actor, { name: "Agustín", email: options.email ?? "Agus@turm.example" })).teamId;
  const clientId = must(await ops.createClient(db, actor, { name: "Grupo Sur" })).clientId;
  const brandId = must(await ops.createBrand(db, actor, { clientId, name: "Sur Hogar", tableroKey: options.key ?? "hog" })).brandId;
  const captureId = must(await ops.createCapture(db, actor, { subject: "Re: campaña", body: "Texto de prueba para la captura" })).captureId;
  await db.update(t.captures).set({ state: "done" }).where(eq(t.captures.id, captureId));
  const [item] = await db
    .insert(t.captureItems)
    .values({ captureId, kind: options.kind ?? "task", title: "Subir anuncios", detail: "Usar piezas nuevas", quote: "subí los\nanuncios", clientId, brandId, assigneeId: options.kind === "decision" ? null : teamId, dueDate: "2027-01-15" })
    .returning();
  return { itemId: item!.id, teamId, brandId, clientId };
}

const load = async (itemId: string) => (await world.db.select().from(t.captureItems).where(eq(t.captureItems.id, itemId)))[0]!;
const dueNow = (itemId: string) => world.db.update(t.captureItems).set({ tableroNextAt: new Date(0) }).where(eq(t.captureItems.id, itemId));

describe("envío al Tablero", () => {
  it("manda la tarea recién al aprobarla, una sola vez, y guarda su enlace", async () => {
    const { db, ownerActor: actor } = world;
    const { itemId } = await proposal();
    expect(await sendQueuedTasks(db)).toBe(0);
    expect(received).toHaveLength(0);

    expect(must(await ops.approveItem(db, actor, { itemId }))).toEqual({ kind: "task", tablero: "queued", problem: null });
    expect(await sendQueuedTasks(db)).toBe(1);
    expect(received).toEqual([
      {
        authorization: "Bearer clave-de-prueba",
        body: {
          externalId: itemId,
          projectKey: "HOG",
          title: "Subir anuncios",
          description: "Usar piezas nuevas\n\n> subí los anuncios\n\nOrigen: Texto cargado en Turm OS: Re: campaña. Aprobada en Turm OS por Lucas.",
          dueDate: "2027-01-15",
          assigneeEmail: "agus@turm.example",
          approvedByEmail: "lucas@example.com",
        },
      },
    ]);
    expect(await load(itemId)).toMatchObject({ tableroState: "sent", tableroTask: "HOG-12", tableroUrl: "https://tablero.example/HOG-12", loadedAt: expect.any(Date) });
    expect(await sendQueuedTasks(db)).toBe(0);

    // Ya existe allá: no se puede volver a poner como pendiente ni mandar de nuevo.
    expect((await ops.setLoaded(db, actor, { itemIds: [itemId], loaded: false })).ok).toBe(false);
    expect(await ops.sendToTablero(db, actor, { itemIds: [itemId] })).toEqual({ ok: false, message: "Esa tarea ya está en el Tablero" });
  });

  it("no manda decisiones ni propuestas descartadas", async () => {
    const { db, ownerActor: actor } = world;
    const { itemId } = await proposal({ kind: "decision" });
    must(await ops.approveItem(db, actor, { itemId }));
    const [task] = await db.insert(t.captureItems).values({ captureId: (await load(itemId)).captureId, kind: "task", title: "Otra" }).returning();
    must(await ops.discardItems(db, actor, { itemIds: [task!.id] }));
    expect(await sendQueuedTasks(db)).toBe(0);
    expect(received).toHaveLength(0);
  });

  it("si el Tablero no responde, reintenta con el mismo identificador y después de varias veces avisa", async () => {
    const { db, ownerActor: actor } = world;
    const { itemId } = await proposal();
    must(await ops.approveItem(db, actor, { itemId }));
    reply = "drop";
    await sendQueuedTasks(db);
    let item = await load(itemId);
    expect(item).toMatchObject({ tableroState: "queued", tableroAttempts: 1, tableroError: "El Tablero no responde", loadedAt: null });
    expect(item.tableroNextAt.getTime()).toBeGreaterThan(Date.now() + 30_000);
    // Hasta que no llegue la hora no insiste.
    expect(await sendQueuedTasks(db)).toBe(0);

    for (let attempt = 2; attempt <= MAX_TABLERO_ATTEMPTS; attempt++) {
      await dueNow(itemId);
      await sendQueuedTasks(db);
    }
    expect(await load(itemId)).toMatchObject({ tableroState: "failed", tableroAttempts: MAX_TABLERO_ATTEMPTS });

    must(await ops.sendToTablero(db, actor, { itemIds: [itemId] }));
    reply = created();
    await sendQueuedTasks(db);
    item = await load(itemId);
    expect(item).toMatchObject({ tableroState: "sent", tableroError: null });
    expect(new Set(received.map((request) => request.body.externalId))).toEqual(new Set([itemId]));
  });

  it("un error del servidor, una clave rechazada o una página que no es la esperada se reintentan", async () => {
    const { db, ownerActor: actor } = world;
    const { itemId } = await proposal();
    must(await ops.approveItem(db, actor, { itemId }));
    const cases: [Reply, string][] = [
      [{ status: 503, body: { ok: false, code: "unavailable", message: "Sin base" } }, "Sin base"],
      [{ status: 401, body: { ok: false, message: "x" } }, "El Tablero no aceptó la clave de conexión"],
      [{ status: 404, body: "<html>" }, "El Tablero respondió con un error (404)"],
      [{ status: 200, body: "<html>" }, "El Tablero respondió con un error (200)"],
    ];
    for (const [answer, message] of cases) {
      reply = answer;
      await dueNow(itemId);
      await sendQueuedTasks(db);
      expect(await load(itemId)).toMatchObject({ tableroState: "queued", tableroError: message });
    }
  });

  it("un rechazo del Tablero queda a la vista y se corrige con Reintentar", async () => {
    const { db, ownerActor: actor } = world;
    const { itemId, brandId } = await proposal({ key: "MAL" });
    must(await ops.approveItem(db, actor, { itemId }));
    reply = { status: 404, body: { ok: false, code: "not_found", message: "El proyecto MAL no existe o no está disponible" } };
    await sendQueuedTasks(db);
    const { pending } = await tasksForTablero(db);
    expect(pending).toMatchObject([{ id: itemId, tableroState: "failed", tableroError: "El proyecto MAL no existe o no está disponible" }]);

    must(await ops.updateBrand(db, actor, { brandId, name: "Sur Hogar", tableroKey: "HOG" }));
    must(await ops.sendToTablero(db, actor, { itemIds: [itemId] }));
    reply = created();
    await sendQueuedTasks(db);
    expect(received.at(-1)!.body.projectKey).toBe("HOG");
    expect((await tasksForTablero(db)).pending).toHaveLength(0);
  });

  it("si falta la clave o el correo lo dice al aprobar, sin llamar al Tablero", async () => {
    const { db, ownerActor: actor } = world;
    const { itemId, teamId, brandId } = await proposal({ key: "", email: "" });
    expect(must(await ops.approveItem(db, actor, { itemId }))).toEqual({ kind: "task", tablero: "failed", problem: "Falta la clave del proyecto del Tablero en la marca Sur Hogar" });
    must(await ops.updateBrand(db, actor, { brandId, name: "Sur Hogar", tableroKey: "HOG" }));
    must(await ops.sendToTablero(db, actor, { itemIds: [itemId] }));
    await sendQueuedTasks(db);
    expect(await load(itemId)).toMatchObject({ tableroState: "failed", tableroError: "Falta el correo del Tablero de Agustín en Equipo" });
    expect(received).toHaveLength(0);
    must(await ops.updateTeamMember(db, actor, { teamId, name: "Agustín", email: "agus@turm.example", active: true }));
    must(await ops.sendToTablero(db, actor, { itemIds: [itemId] }));
    await sendQueuedTasks(db);
    expect(received).toHaveLength(1);
  });

  it("lo aprobado antes de activar la conexión no se manda solo", async () => {
    const { db, ownerActor: actor } = world;
    const { itemId } = await proposal();
    const url = process.env.TABLERO_URL;
    delete process.env.TABLERO_URL;
    expect(must(await ops.approveItem(db, actor, { itemId }))).toMatchObject({ tablero: "manual" });
    expect(await ops.sendToTablero(db, actor, { itemIds: [itemId] })).toEqual({ ok: false, message: "La conexión con el Tablero no está activada" });
    process.env.TABLERO_URL = url;
    expect(await sendQueuedTasks(db)).toBe(0);
    must(await ops.sendToTablero(db, actor, { itemIds: [itemId] }));
    expect(await sendQueuedTasks(db)).toBe(1);
  });

  it("marcarla como cargada a mano la saca de la cola", async () => {
    const { db, ownerActor: actor } = world;
    const { itemId } = await proposal();
    must(await ops.approveItem(db, actor, { itemId }));
    must(await ops.setLoaded(db, actor, { itemIds: [itemId], loaded: true }));
    expect(await sendQueuedTasks(db)).toBe(0);
    expect(received).toHaveLength(0);
  });

  it("solo el worker registra la respuesta del Tablero", async () => {
    const { itemId } = await proposal();
    const { run } = await import("@/server/actions");
    expect(await run("recordTableroResult" as never, { itemId, ok: true, task: "X-1", url: "x" })).toEqual({ ok: false, message: "Acción desconocida" });
  });
});

describe("revisión de los vínculos", () => {
  it("dice qué marcas y personas no coinciden con el Tablero", async () => {
    const { db, ownerActor: actor } = world;
    const { clientId } = await proposal();
    must(await ops.createBrand(db, actor, { clientId, name: "Sin clave" }));
    must(await ops.createTeamMember(db, actor, { name: "Vale", email: "" }));
    reply = { status: 200, body: { ok: true, data: { projects: [{ key: "ACM", name: "Acme" }], people: [{ name: "Lucas", email: "Lucas@example.com" }, { name: "Agus", email: "agus@turm.example" }] } } };
    const check = await checkTableroLinks(db);
    expect(check.ok && check.problems.map((problem) => problem.text)).toEqual([
      "La marca Sin clave no tiene la clave de su proyecto",
      "La marca Sur Hogar usa la clave HOG, que no es de un proyecto activo del Tablero",
      "Vale no tiene cargado su correo del Tablero",
      "Ana aprueba con ana@example.com, que no es una cuenta activa del Tablero: sus tareas no se van a poder crear",
    ]);
    reply = "drop";
    expect(await checkTableroLinks(db)).toEqual({ ok: false, message: "El Tablero no responde" });
  });
});

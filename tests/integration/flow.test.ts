import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import * as t from "@/db/schema";
import { MAX_CAPTURE_ATTEMPTS, type ExtractionContext, type ExtractionOutput } from "@/domain/capture";
import { logIn, userFromSession } from "@/server/auth";
import type { Extractor } from "@/server/capture-ai";
import { processPendingCaptures } from "@/server/capture";
import * as ops from "@/server/ops";
import { captureInbox, clientDetail, dashboard, tasksForTablero } from "@/server/queries";
import { freshWorld, must } from "../helpers/world";

let world: Awaited<ReturnType<typeof freshWorld>>;
beforeEach(async () => {
  world = await freshWorld();
});

/** Cliente con dos marcas y un equipo de dos, con Meta de una marca a cargo de Agustín. */
async function setup() {
  const { db, memberActor: actor } = world;
  const agus = must(await ops.createTeamMember(db, actor, { name: "Agustín", email: "agus@turm.com.ar" })).teamId;
  const vale = must(await ops.createTeamMember(db, actor, { name: "Valentina", email: "" })).teamId;
  const clientId = must(await ops.createClient(db, actor, { name: "Grupo Sur", domains: "grupo-sur.com, @sur.com.ar", contact: "", notes: "" })).clientId;
  const hogar = must(await ops.createBrand(db, actor, { clientId, name: "Sur Hogar", tableroKey: "hog" })).brandId;
  const autos = must(await ops.createBrand(db, actor, { clientId, name: "Sur Autos", tableroKey: "AUT" })).brandId;
  must(await ops.setBrandOwners(db, actor, { brandId: hogar, service: "meta_ads", teamIds: [agus] }));
  return { agus, vale, clientId, hogar, autos };
}

describe("accesos", () => {
  it("solo el propietario da acceso, y la cuenta nueva entra con contraseña temporal", async () => {
    const { db, ownerActor, memberActor } = world;
    expect(await ops.createUser(db, memberActor, { name: "Intruso", email: "x@example.com" })).toEqual({ ok: false, message: "Solo el propietario puede hacer esto" });
    const { temporaryPassword, userId } = must(await ops.createUser(db, ownerActor, { name: "Agostina", email: "Agos@Example.com" }));
    const login = await logIn(db, "agos@example.com", temporaryPassword);
    expect(login).toMatchObject({ ok: true, mustChangePassword: true });
    expect(await ops.createUser(db, ownerActor, { name: "Otra", email: "agos@example.com" })).toEqual({ ok: false, message: "Ya hay una cuenta con ese correo" });

    // Sin acceso: se cierran sus sesiones y no puede volver a entrar.
    must(await ops.setUserActive(db, ownerActor, { userId, active: false }));
    if (login.ok) expect(await userFromSession(db, login.token)).toBeNull();
    expect((await logIn(db, "agos@example.com", temporaryPassword)).ok).toBe(false);
    expect(await ops.setUserActive(db, ownerActor, { userId: ownerActor.id, active: false })).toEqual({ ok: false, message: "No podés quitarte el acceso a vos mismo" });
  });

  it("bloquea la cuenta después de muchos intentos fallidos", async () => {
    for (let attempt = 0; attempt < 8; attempt++) await logIn(world.db, "ana@example.com", "incorrecta");
    const result = await logIn(world.db, "ana@example.com", "contraseña-de-prueba");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toContain("Demasiados intentos");
  });

  it("solo el sistema registra lo que devolvió la IA", async () => {
    const result = await ops.recordExtraction(world.db, { captureId: "00000000-0000-0000-0000-000000000000", ok: false, error: "x" });
    expect(result.ok).toBe(false);
  });
});

describe("clientes y marcas", () => {
  it("guarda dominios limpios, claves en mayúsculas y deja registro", async () => {
    const { clientId } = await setup();
    const detail = (await clientDetail(world.db, clientId))!;
    expect(detail.client.domains).toBe("grupo-sur.com\nsur.com.ar");
    expect(detail.brands.map((brand) => [brand.name, brand.tableroKey])).toEqual([
      ["Sur Autos", "AUT"],
      ["Sur Hogar", "HOG"],
    ]);
    expect(detail.history.map((entry) => entry.summary)).toContain("Ana puso a Agustín a cargo de Meta Ads en Sur Hogar");
    expect(await ops.createClient(world.db, world.memberActor, { name: "Grupo Sur" })).toEqual({ ok: false, message: "Ya existe uno con ese nombre" });
  });

  it("no acepta una marca de otro cliente en una decisión", async () => {
    const { hogar } = await setup();
    const other = must(await ops.createClient(world.db, world.memberActor, { name: "Acme" })).clientId;
    const result = await ops.createDecision(world.db, world.memberActor, { clientId: other, brandId: hogar, title: "Algo", decidedOn: "2026-12-19" });
    expect(result).toEqual({ ok: false, message: "La marca no es de ese cliente" });
  });
});

describe("captura", () => {
  /** IA falsa: devuelve lo que se le indique y guarda el contexto que recibió. */
  function fakeExtractor(output: (context: ExtractionContext) => ExtractionOutput) {
    const seen: ExtractionContext[] = [];
    const extractor: Extractor = async (context) => {
      seen.push(context);
      return { output: output(context), model: "claude-haiku-5-5", inputTokens: 1000, outputTokens: 200 };
    };
    return { extractor, seen };
  }

  it("de un mail de un cliente a una tarea asignada y una decisión en su ficha", async () => {
    const { db, memberActor: actor } = world;
    const { agus, vale, clientId, hogar, autos } = await setup();
    const [capture] = await db
      .insert(t.captures)
      .values({ source: "gmail", subject: "Re: campaña", body: "Mail largo", fromAddress: "Marta <marta@ventas.grupo-sur.com>", createdById: actor.id })
      .returning();

    const { extractor, seen } = fakeExtractor(() => ({
      client_key: null,
      resolved: [],
      items: [
        { kind: "task", title: "Subir anuncios de verano", detail: "Usar piezas nuevas", quote: "subí los anuncios", brand_key: "C1M2", service: "meta_ads", concerns: "other", assignee_key: null, due_date: "2026-12-23" },
        { kind: "task", title: "Revisar keywords", detail: "", quote: "", brand_key: null, service: "google_ads", concerns: "other", assignee_key: null, due_date: null },
        { kind: "decision", title: "Se pausa Google en enero", detail: "", quote: "pausamos Google", brand_key: null, service: "google_ads", concerns: "other", assignee_key: null, due_date: null },
      ],
    }));
    expect(await processPendingCaptures(extractor, db)).toBe(1);
    // El dominio del remitente alcanzó para saber el cliente.
    expect(seen[0]!.fixedClientId).toBe(clientId);

    const inbox = await captureInbox(db, world.ownerActor);
    const [first, second, decision] = inbox.groups[0]!.items;
    expect(first).toMatchObject({ clientId, brandId: hogar, assigneeId: agus, dueDate: "2026-12-23" });
    expect(second).toMatchObject({ clientId, brandId: null, assigneeId: null });
    expect((await dashboard(db, world.ownerActor)).proposed).toBe(3);

    // Sin marca ni responsable no se aprueba; al elegir la marca se completa lo que falta.
    expect(await ops.approveItem(db, actor, { itemId: second!.id })).toEqual({ ok: false, message: "Elegí la marca: es el proyecto del Tablero donde va la tarea" });
    must(await ops.updateItem(db, actor, { itemId: second!.id, brandId: autos }));
    expect(await ops.approveItem(db, actor, { itemId: second!.id })).toEqual({ ok: false, message: "Elegí quién se hace cargo de la tarea" });
    must(await ops.updateItem(db, actor, { itemId: second!.id, assigneeId: vale }));
    // Editar un campo no borra los demás.
    must(await ops.updateItem(db, actor, { itemId: first!.id, title: "Subir anuncios de verano" }));
    const [kept] = await db.select().from(t.captureItems).where(eq(t.captureItems.id, first!.id));
    expect(kept).toMatchObject({ detail: "Usar piezas nuevas", dueDate: "2026-12-23", assigneeId: agus });

    must(await ops.approveItem(db, actor, { itemId: first!.id }));
    must(await ops.approveItem(db, actor, { itemId: second!.id }));
    must(await ops.approveItem(db, actor, { itemId: decision!.id }));
    expect(await ops.approveItem(db, actor, { itemId: decision!.id })).toEqual({ ok: false, message: "Esta propuesta ya se revisó" });

    const { pending } = await tasksForTablero(db);
    expect(pending.map((task) => [task.title, task.tableroKey, task.assigneeName])).toEqual([
      ["Subir anuncios de verano", "HOG", "Agustín"],
      ["Revisar keywords", "AUT", "Valentina"],
    ]);
    const detail = (await clientDetail(db, clientId))!;
    expect(detail.decisions.map((row) => row.title)).toEqual(["Se pausa Google en enero"]);

    // Una marca con tareas sin pasar no se puede borrar.
    expect((await ops.deleteBrand(db, actor, { brandId: hogar })).ok).toBe(false);
    must(await ops.setLoaded(db, actor, { itemIds: pending.map((task) => task.id), loaded: true }));
    const after = await tasksForTablero(db);
    expect(after.pending).toHaveLength(0);
    expect(after.loaded).toHaveLength(2);
    must(await ops.deleteBrand(db, actor, { brandId: hogar }));
  });

  it("cambiar de cliente reinicia la marca; un responsable inactivo no se puede elegir", async () => {
    const { db, memberActor: actor } = world;
    const { vale } = await setup();
    const acme = must(await ops.createClient(db, actor, { name: "Acme" })).clientId;
    const acmeBrand = must(await ops.createBrand(db, actor, { clientId: acme, name: "Acme" })).brandId;
    const captureId = must(await ops.createCapture(db, actor, { subject: "Notas", body: "Notas de la reunión de hoy con el cliente" })).captureId;
    const { extractor } = fakeExtractor(() => ({ client_key: "C2", resolved: [], items: [{ kind: "task", title: "Mandar reporte", detail: "", quote: "", brand_key: null, service: null, concerns: "other", assignee_key: null, due_date: null }] }));
    await processPendingCaptures(extractor, db);
    const [item] = await db.select().from(t.captureItems).where(eq(t.captureItems.captureId, captureId));
    expect(item!.clientId).not.toBe(acme);

    must(await ops.updateItem(db, actor, { itemId: item!.id, clientId: acme }));
    const [moved] = await db.select().from(t.captureItems).where(eq(t.captureItems.id, item!.id));
    expect(moved).toMatchObject({ clientId: acme, brandId: acmeBrand });

    must(await ops.updateTeamMember(db, actor, { teamId: vale, name: "Valentina", email: "", active: false }));
    expect(await ops.updateItem(db, actor, { itemId: item!.id, assigneeId: vale })).toEqual({ ok: false, message: "Valentina ya no está activa en el equipo" });
  });

  it("reintenta cuando la IA falla y la marca como fallida al quinto intento", async () => {
    const { db, memberActor: actor } = world;
    const captureId = must(await ops.createCapture(db, actor, { body: "Un texto cualquiera para la captura" })).captureId;
    const failing: Extractor = async () => {
      throw new Error("Sin conexión");
    };
    for (let attempt = 1; attempt <= MAX_CAPTURE_ATTEMPTS; attempt++) {
      await db.update(t.captures).set({ nextAttemptAt: new Date(0) }).where(eq(t.captures.id, captureId));
      await processPendingCaptures(failing, db);
    }
    const [capture] = await db.select().from(t.captures).where(eq(t.captures.id, captureId));
    expect(capture).toMatchObject({ state: "failed", attempts: MAX_CAPTURE_ATTEMPTS, error: "Sin conexión" });

    must(await ops.retryCapture(db, actor, { captureId }));
    const { extractor } = fakeExtractor(() => ({ client_key: null, resolved: [], items: [] }));
    await processPendingCaptures(extractor, db);
    const [done] = await db.select().from(t.captures).where(eq(t.captures.id, captureId));
    expect(done).toMatchObject({ state: "done", inputTokens: 1000, outputTokens: 200 });
  });

  it("«ya está hecha» y «no sirve» se distinguen y se recuperan; lo aprobado, no", async () => {
    const { db, memberActor: actor } = world;
    const { agus, clientId, hogar } = await setup();
    const captureId = must(await ops.createCapture(db, actor, { body: "Notas de la reunión de hoy con el cliente", clientId })).captureId;
    const item = (kind: "task" | "decision", title: string) => ({ kind, title, detail: "", quote: "", brand_key: "C1M2", service: "meta_ads", concerns: "other" as const, assignee_key: null, due_date: null });
    const { extractor } = fakeExtractor(() => ({ client_key: null, resolved: [], items: [item("task", "Una"), item("task", "Dos"), item("task", "Tres"), item("decision", "Cuatro")] }));
    await processPendingCaptures(extractor, db);
    const items = (await captureInbox(db, world.ownerActor)).groups[0]!.items;
    const id = (title: string) => items.find((row) => row.title === title)!.id;
    expect(items[0]).toMatchObject({ brandId: hogar, assigneeId: agus });

    must(await ops.markDone(db, actor, { itemId: id("Una") }));
    must(await ops.discardItems(db, actor, { itemIds: [id("Dos")] }));
    expect(await ops.markDone(db, actor, { itemId: id("Cuatro") })).toEqual({ ok: false, message: "Solo una tarea puede estar hecha" });
    const reviewed = (await captureInbox(db, world.ownerActor)).reviewed;
    expect(reviewed.map((row) => [row.title, row.state]).sort()).toEqual([["Dos", "discarded"], ["Una", "done"]]);
    expect(reviewed[0]!.capture.id).toBe(captureId);
    expect((await tasksForTablero(db)).pending).toHaveLength(0);

    must(await ops.restoreItem(db, actor, { itemId: id("Una") }));
    must(await ops.restoreItem(db, actor, { itemId: id("Dos") }));

    // Varias juntas: si una no se puede, no se aprueba ninguna.
    must(await ops.updateItem(db, actor, { itemId: id("Tres"), assigneeId: null }));
    expect((await ops.approveItems(db, actor, { itemIds: [id("Una"), id("Tres")] })).ok).toBe(false);
    expect((await dashboard(db, world.ownerActor)).proposed).toBe(4);
    must(await ops.approveItems(db, actor, { itemIds: [id("Una"), id("Cuatro")] }));
    expect((await tasksForTablero(db)).pending.map((task) => task.title)).toEqual(["Una"]);
    expect((await clientDetail(db, clientId))!.decisions.map((row) => row.title)).toEqual(["Cuatro"]);
    expect(await ops.restoreItem(db, actor, { itemId: id("Una") })).toMatchObject({ ok: false });
  });

  it("descartar una captura descarta sus propuestas pendientes", async () => {
    const { db, memberActor: actor } = world;
    const captureId = must(await ops.createCapture(db, actor, { body: "Otro texto cualquiera para la captura" })).captureId;
    const { extractor } = fakeExtractor(() => ({ client_key: null, resolved: [], items: [{ kind: "decision", title: "Algo", detail: "", quote: "", brand_key: null, service: null, concerns: "other", assignee_key: null, due_date: null }] }));
    await processPendingCaptures(extractor, db);
    must(await ops.discardCapture(db, actor, { captureId }));
    expect((await captureInbox(db, world.ownerActor)).groups).toHaveLength(0);
    expect(await ops.createCapture(db, actor, { body: "corto" })).toMatchObject({ ok: false });
  });
});

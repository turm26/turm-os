import { and, asc, eq, inArray, isNull, notInArray, or, type SQL } from "drizzle-orm";
import { z } from "zod";
import type { Db, Tx } from "@/db/client";
import * as t from "@/db/schema";
import { MAX_CAPTURE_ATTEMPTS, MAX_CAPTURE_CHARS, MAX_TABLERO_ATTEMPTS, retryDelayMs, type Proposal } from "@/domain/capture";
import { parseDomains, todayInZone } from "@/domain/text";
import { generateTemporaryPassword, hashPassword, normalizeEmail } from "./auth";
import { tableroReady } from "./tablero-api";
import { UserError, optionalDate, optionalText, optionalUuid, perform, requiredText, uuidSchema, type Actor, type Log } from "./core";

/**
 * Todas las escrituras de Turm OS. Cada una valida su entrada, revisa permisos y deja
 * constancia en el registro de cambios (ver perform en core.ts).
 */

const serviceKey = z.string().trim().min(1, "Falta el servicio").max(60, "Servicio inválido");
const serviceSchema = z.preprocess((value) => (value === "" ? null : value), serviceKey.nullable());

/** Un servicio existente. Para elegirlo de nuevo tiene que estar activo, salvo que ya estuviera elegido. */
async function serviceOf(tx: Tx, key: string, options: { mustBeActive: boolean }) {
  const service = await one(tx.select().from(t.services).where(eq(t.services.key, key)), "No existe ese servicio");
  if (options.mustBeActive && !service.active) throw new UserError(`El servicio ${service.name} está desactivado`);
  return service;
}

async function one<T>(rows: Promise<T[]>, missing: string): Promise<T> {
  const [row] = await rows;
  if (!row) throw new UserError(missing);
  return row;
}

const clientName = async (tx: Tx, clientId: string) => (await one(tx.select({ name: t.clients.name }).from(t.clients).where(eq(t.clients.id, clientId)), "No existe ese cliente")).name;

async function brandOfClient(tx: Tx, brandId: string, clientId: string) {
  const brand = await one(tx.select().from(t.brands).where(eq(t.brands.id, brandId)), "No existe esa marca");
  if (brand.clientId !== clientId) throw new UserError("La marca no es de ese cliente");
  return brand;
}

async function activeTeamMember(tx: Tx, teamId: string) {
  const person = await one(tx.select().from(t.team).where(eq(t.team.id, teamId)), "No existe esa persona");
  if (!person.active) throw new UserError(`${person.name} ya no está activa en el equipo`);
  return person;
}

/** De dónde vienen las capturas privadas: el correo de una persona. */
const PRIVATE_SOURCES: (typeof t.captures.$inferSelect)["source"][] = ["gmail", "meet"];

/** Lo que entra por el correo de alguien lo ven esa persona y el propietario; el resto, todos. */
export function visibleTo(viewer: Pick<Actor, "id" | "role">): SQL | undefined {
  if (viewer.role === "owner") return undefined;
  return or(notInArray(t.captures.source, PRIVATE_SOURCES), eq(t.captures.createdById, viewer.id));
}

const visibleCapture = (tx: Tx, actor: Actor, captureId: string) =>
  one(tx.select().from(t.captures).where(and(eq(t.captures.id, captureId), visibleTo(actor))), "No existe esa captura");

// --- Accesos (solo propietario) ---

export const createUser = (db: Db, actor: Actor, input: unknown) =>
  perform(
    db,
    actor,
    {
      ownerOnly: true,
      input,
      schema: z.object({ name: requiredText("el nombre", 120), email: z.email("El correo no es válido"), role: z.enum(["owner", "member"]).default("member") }),
    },
    async (tx, data, log) => {
      const temporaryPassword = generateTemporaryPassword();
      const [user] = await tx
        .insert(t.users)
        .values({ name: data.name, email: normalizeEmail(data.email), role: data.role, passwordHash: await hashPassword(temporaryPassword) })
        .onConflictDoNothing()
        .returning({ id: t.users.id });
      if (!user) throw new UserError("Ya hay una cuenta con ese correo");
      await log("user.create", `${actor.name} dio acceso a ${data.name} (${data.role === "owner" ? "propietario" : "usuario"})`);
      return { userId: user.id, temporaryPassword };
    },
  );

export const resetPassword = (db: Db, actor: Actor, input: unknown) =>
  perform(db, actor, { ownerOnly: true, input, schema: z.object({ userId: uuidSchema }) }, async (tx, data, log) => {
    const user = await one(tx.select().from(t.users).where(eq(t.users.id, data.userId)), "No existe esa cuenta");
    const temporaryPassword = generateTemporaryPassword();
    await tx.update(t.users).set({ passwordHash: await hashPassword(temporaryPassword), mustChangePassword: true, failedLogins: 0, lockedUntil: null }).where(eq(t.users.id, user.id));
    await tx.delete(t.sessions).where(eq(t.sessions.userId, user.id));
    await log("user.reset_password", `${actor.name} generó una contraseña temporal para ${user.name}`);
    return { temporaryPassword };
  });

export const setUserActive = (db: Db, actor: Actor, input: unknown) =>
  perform(db, actor, { ownerOnly: true, input, schema: z.object({ userId: uuidSchema, active: z.boolean() }) }, async (tx, data, log) => {
    if (data.userId === actor.id) throw new UserError("No podés quitarte el acceso a vos mismo");
    const user = await one(tx.select().from(t.users).where(eq(t.users.id, data.userId)), "No existe esa cuenta");
    await tx.update(t.users).set({ deactivatedAt: data.active ? null : new Date() }).where(eq(t.users.id, user.id));
    if (!data.active) await tx.delete(t.sessions).where(eq(t.sessions.userId, user.id));
    await log(data.active ? "user.activate" : "user.deactivate", `${actor.name} ${data.active ? "devolvió" : "quitó"} el acceso a ${user.name}`);
    return null;
  });

// --- Equipo (personas que reciben tareas en el Tablero) ---

const teamFields = { name: requiredText("el nombre", 120), email: z.preprocess((value) => (value === "" ? null : value), z.email("El correo no es válido").nullable()).default(null) };

export const createTeamMember = (db: Db, actor: Actor, input: unknown) =>
  perform(db, actor, { input, schema: z.object(teamFields) }, async (tx, data, log) => {
    const [person] = await tx
      .insert(t.team)
      .values({ name: data.name, email: data.email ? normalizeEmail(data.email) : null })
      .returning({ id: t.team.id });
    await log("team.create", `${actor.name} sumó a ${data.name} al equipo`);
    return { teamId: person!.id };
  });

export const updateTeamMember = (db: Db, actor: Actor, input: unknown) =>
  perform(db, actor, { input, schema: z.object({ teamId: uuidSchema, ...teamFields, active: z.boolean() }) }, async (tx, data, log) => {
    const before = await one(tx.select().from(t.team).where(eq(t.team.id, data.teamId)), "No existe esa persona");
    await tx.update(t.team).set({ name: data.name, email: data.email ? normalizeEmail(data.email) : null, active: data.active }).where(eq(t.team.id, before.id));
    await log("team.update", before.active && !data.active ? `${actor.name} marcó a ${data.name} como inactiva` : `${actor.name} editó a ${data.name}`);
    return null;
  });

// --- Clientes, marcas y responsables ---

const clientFields = {
  name: requiredText("el nombre", 120),
  domains: optionalText(1000),
  contact: optionalText(2000),
  notes: optionalText(8000),
  internal: z.boolean().default(false),
};

export const createClient = (db: Db, actor: Actor, input: unknown) =>
  perform(db, actor, { input, schema: z.object(clientFields) }, async (tx, data, log) => {
    const [client] = await tx
      .insert(t.clients)
      .values({ ...data, domains: parseDomains(data.domains).join("\n") })
      .returning({ id: t.clients.id });
    await log("client.create", `${actor.name} creó el cliente ${data.name}`, client!.id);
    return { clientId: client!.id };
  });

export const updateClient = (db: Db, actor: Actor, input: unknown) =>
  perform(db, actor, { input, schema: z.object({ clientId: uuidSchema, ...clientFields, active: z.boolean() }) }, async (tx, data, log) => {
    const { clientId, ...fields } = data;
    await clientName(tx, clientId);
    await tx
      .update(t.clients)
      .set({ ...fields, domains: parseDomains(fields.domains).join("\n") })
      .where(eq(t.clients.id, clientId));
    await log("client.update", `${actor.name} editó la ficha de ${data.name}`, clientId);
    return null;
  });

const brandFields = { name: requiredText("el nombre de la marca", 120), tableroKey: z.string().trim().max(20, "La clave del Tablero es demasiado larga").default("").transform((key) => key.toUpperCase()), notes: optionalText(4000) };

export const createBrand = (db: Db, actor: Actor, input: unknown) =>
  perform(db, actor, { input, schema: z.object({ clientId: uuidSchema, ...brandFields }) }, async (tx, data, log) => {
    const name = await clientName(tx, data.clientId);
    const [brand] = await tx.insert(t.brands).values(data).returning({ id: t.brands.id });
    await log("brand.create", `${actor.name} sumó la marca ${data.name} a ${name}`, data.clientId);
    return { brandId: brand!.id };
  });

export const updateBrand = (db: Db, actor: Actor, input: unknown) =>
  perform(db, actor, { input, schema: z.object({ brandId: uuidSchema, ...brandFields }) }, async (tx, data, log) => {
    const brand = await one(tx.select().from(t.brands).where(eq(t.brands.id, data.brandId)), "No existe esa marca");
    await tx.update(t.brands).set({ name: data.name, tableroKey: data.tableroKey, notes: data.notes }).where(eq(t.brands.id, brand.id));
    await log("brand.update", `${actor.name} editó la marca ${data.name}`, brand.clientId);
    return null;
  });

export const deleteBrand = (db: Db, actor: Actor, input: unknown) =>
  perform(db, actor, { input, schema: z.object({ brandId: uuidSchema }) }, async (tx, data, log) => {
    const brand = await one(tx.select().from(t.brands).where(eq(t.brands.id, data.brandId)), "No existe esa marca");
    const pending = await tx
      .select({ id: t.captureItems.id })
      .from(t.captureItems)
      .where(and(eq(t.captureItems.brandId, brand.id), eq(t.captureItems.state, "approved"), eq(t.captureItems.kind, "task"), isNull(t.captureItems.loadedAt)));
    if (pending.length > 0) throw new UserError("Esta marca tiene tareas aprobadas sin pasar al Tablero. Pasalas antes de borrarla.");
    await tx.delete(t.brands).where(eq(t.brands.id, brand.id));
    await log("brand.delete", `${actor.name} borró la marca ${brand.name}`, brand.clientId);
    return null;
  });

/** Pasa una marca a otro cliente, con todo lo que cuelga de ella (decisiones, notas y propuestas). */
export const moveBrand = (db: Db, actor: Actor, input: unknown) =>
  perform(db, actor, { input, schema: z.object({ brandId: uuidSchema, clientId: uuidSchema }) }, async (tx, data, log) => {
    const brand = await one(tx.select().from(t.brands).where(eq(t.brands.id, data.brandId)), "No existe esa marca");
    if (brand.clientId === data.clientId) throw new UserError("La marca ya es de ese cliente");
    const from = await clientName(tx, brand.clientId);
    const to = await clientName(tx, data.clientId);
    const [clash] = await tx.select({ id: t.brands.id }).from(t.brands).where(and(eq(t.brands.clientId, data.clientId), eq(t.brands.name, brand.name)));
    if (clash) throw new UserError(`${to} ya tiene una marca llamada ${brand.name}`);
    await tx.update(t.brands).set({ clientId: data.clientId }).where(eq(t.brands.id, brand.id));
    await tx.update(t.decisions).set({ clientId: data.clientId }).where(eq(t.decisions.brandId, brand.id));
    await tx.update(t.notes).set({ clientId: data.clientId }).where(eq(t.notes.brandId, brand.id));
    await tx.update(t.captureItems).set({ clientId: data.clientId }).where(eq(t.captureItems.brandId, brand.id));
    await tx.update(t.captures).set({ clientId: data.clientId }).where(eq(t.captures.brandId, brand.id));
    await log("brand.move", `${actor.name} pasó la marca ${brand.name} de ${from} a ${to}`, brand.clientId);
    await log("brand.move", `${actor.name} pasó la marca ${brand.name} de ${from} a ${to}`, data.clientId);
    return null;
  });

/** Borra un cliente con sus marcas, decisiones y notas; sus capturas quedan sin cliente. Solo el propietario. */
export const deleteClient = (db: Db, actor: Actor, input: unknown) =>
  perform(db, actor, { input, ownerOnly: true, schema: z.object({ clientId: uuidSchema }) }, async (tx, data, log) => {
    const name = await clientName(tx, data.clientId);
    const pending = await tx
      .select({ id: t.captureItems.id })
      .from(t.captureItems)
      .where(and(eq(t.captureItems.clientId, data.clientId), eq(t.captureItems.state, "approved"), eq(t.captureItems.kind, "task"), isNull(t.captureItems.loadedAt)));
    if (pending.length > 0) throw new UserError("Este cliente tiene tareas aprobadas sin pasar al Tablero. Pasalas antes de borrarlo.");
    const brands = await tx.select({ name: t.brands.name }).from(t.brands).where(eq(t.brands.clientId, data.clientId));
    await tx.delete(t.clients).where(eq(t.clients.id, data.clientId));
    const withBrands = brands.length ? ` y sus marcas ${brands.map((brand) => brand.name).join(", ")}` : "";
    await log("client.delete", `${actor.name} borró el cliente ${name}${withBrands}`, data.clientId);
    return null;
  });

// --- Servicios ---

/** Clave fija a partir del nombre: minúsculas, sin acentos y con guiones bajos. */
function serviceKeyFrom(name: string) {
  const base = name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 40);
  return base || "servicio";
}

export const createService = (db: Db, actor: Actor, input: unknown) =>
  perform(db, actor, { input, ownerOnly: true, schema: z.object({ name: requiredText("el nombre del servicio", 60) }) }, async (tx, data, log) => {
    const existing = await tx.select({ key: t.services.key, position: t.services.position }).from(t.services);
    const base = serviceKeyFrom(data.name);
    let key = base;
    for (let n = 2; existing.some((service) => service.key === key); n++) key = `${base}_${n}`;
    const last = Math.max(0, ...existing.filter((service) => service.key !== "other").map((service) => service.position));
    await tx.insert(t.services).values({ key, name: data.name, position: last + 1 });
    await log("service.create", `${actor.name} creó el servicio ${data.name}`);
    return { key };
  });

export const updateService = (db: Db, actor: Actor, input: unknown) =>
  perform(
    db,
    actor,
    { input, ownerOnly: true, schema: z.object({ key: serviceKey, name: requiredText("el nombre del servicio", 60), active: z.boolean() }) },
    async (tx, data, log) => {
      const before = await serviceOf(tx, data.key, { mustBeActive: false });
      await tx.update(t.services).set({ name: data.name, active: data.active }).where(eq(t.services.key, before.key));
      const changes = [
        before.name !== data.name ? `renombró el servicio ${before.name} a ${data.name}` : null,
        before.active && !data.active ? `desactivó el servicio ${data.name}` : null,
        !before.active && data.active ? `reactivó el servicio ${data.name}` : null,
      ].filter(Boolean);
      if (changes.length) await log("service.update", `${actor.name} ${changes.join(" y ")}`);
      return null;
    },
  );

/** Define quiénes se ocupan de un servicio de una marca, en orden: el primero es el principal. */
export const setBrandOwners = (db: Db, actor: Actor, input: unknown) =>
  perform(
    db,
    actor,
    { input, schema: z.object({ brandId: uuidSchema, service: serviceKey, teamIds: z.array(uuidSchema).max(20, "Demasiadas personas") }) },
    async (tx, data, log) => {
      const brand = await one(tx.select().from(t.brands).where(eq(t.brands.id, data.brandId)), "No existe esa marca");
      const teamIds = [...new Set(data.teamIds)];
      const before = await tx
        .select({ teamId: t.brandOwners.teamId })
        .from(t.brandOwners)
        .where(and(eq(t.brandOwners.brandId, brand.id), eq(t.brandOwners.service, data.service)));
      const kept = new Set(before.map((owner) => owner.teamId));
      // En un servicio desactivado se puede quitar o reordenar, pero no sumar gente.
      const service = await serviceOf(tx, data.service, { mustBeActive: teamIds.some((teamId) => !kept.has(teamId)) });
      // Quien ya estaba puede seguir aunque esté inactivo; a alguien nuevo solo si está activo.
      const people = [];
      for (const teamId of teamIds) {
        people.push(kept.has(teamId) ? await one(tx.select().from(t.team).where(eq(t.team.id, teamId)), "No existe esa persona") : await activeTeamMember(tx, teamId));
      }
      await tx.delete(t.brandOwners).where(and(eq(t.brandOwners.brandId, brand.id), eq(t.brandOwners.service, data.service)));
      if (people.length) {
        await tx.insert(t.brandOwners).values(people.map((person, position) => ({ brandId: brand.id, service: data.service, teamId: person.id, position })));
      }
      const label = service.name;
      const summary = people.length
        ? `${actor.name} puso a ${people.map((person) => person.name).join(", ")} a cargo de ${label} en ${brand.name}${people.length > 1 ? ` (principal: ${people[0]!.name})` : ""}`
        : `${actor.name} dejó sin responsable ${label} en ${brand.name}`;
      await log("brand.owner", summary, brand.clientId);
      return null;
    },
  );

// --- Decisiones ---

export const createDecision = (db: Db, actor: Actor, input: unknown) =>
  perform(
    db,
    actor,
    { input, schema: z.object({ clientId: uuidSchema, brandId: optionalUuid.default(null), title: requiredText("la decisión", 300), detail: optionalText(4000), decidedOn: z.iso.date("Fecha inválida") }) },
    async (tx, data, log) => {
      const name = await clientName(tx, data.clientId);
      if (data.brandId) await brandOfClient(tx, data.brandId, data.clientId);
      const [decision] = await tx.insert(t.decisions).values({ ...data, createdById: actor.id }).returning({ id: t.decisions.id });
      await log("decision.create", `${actor.name} registró una decisión de ${name}: ${data.title}`, data.clientId);
      return { decisionId: decision!.id };
    },
  );

export const deleteDecision = (db: Db, actor: Actor, input: unknown) =>
  perform(db, actor, { input, schema: z.object({ decisionId: uuidSchema }) }, async (tx, data, log) => {
    const decision = await one(tx.select().from(t.decisions).where(eq(t.decisions.id, data.decisionId)), "No existe esa decisión");
    await tx.delete(t.decisions).where(eq(t.decisions.id, decision.id));
    await log("decision.delete", `${actor.name} borró la decisión «${decision.title}»`, decision.clientId);
    return null;
  });

// --- Captura ---

export const createCapture = (db: Db, actor: Actor, input: unknown) =>
  perform(
    db,
    actor,
    {
      input,
      schema: z.object({
        subject: optionalText(300),
        body: z.string().trim().min(20, "Pegá un texto más largo: con tan poco la IA no tiene de dónde sacar tareas").max(MAX_CAPTURE_CHARS, "El texto es demasiado largo: dividilo en partes"),
        clientId: optionalUuid.default(null),
      }),
    },
    async (tx, data, log) => {
      if (data.clientId) await clientName(tx, data.clientId);
      const [capture] = await tx
        .insert(t.captures)
        .values({ source: "manual", subject: data.subject, body: data.body, clientId: data.clientId, createdById: actor.id })
        .returning({ id: t.captures.id });
      await log("capture.create", `${actor.name} cargó un texto para la captura${data.subject ? `: ${data.subject}` : ""}`, data.clientId);
      return { captureId: capture!.id };
    },
  );

export const discardCapture = (db: Db, actor: Actor, input: unknown) =>
  perform(db, actor, { input, schema: z.object({ captureId: uuidSchema }) }, async (tx, data, log) => {
    const capture = await visibleCapture(tx, actor, data.captureId);
    await tx.update(t.captures).set({ state: "discarded" }).where(eq(t.captures.id, capture.id));
    await tx
      .update(t.captureItems)
      .set({ state: "discarded", reviewedById: actor.id, reviewedAt: new Date() })
      .where(and(eq(t.captureItems.captureId, capture.id), eq(t.captureItems.state, "proposed")));
    await log("capture.discard", `${actor.name} descartó la captura${capture.subject ? ` «${capture.subject}»` : ""}`, capture.clientId);
    return null;
  });

export const retryCapture = (db: Db, actor: Actor, input: unknown) =>
  perform(db, actor, { input, schema: z.object({ captureId: uuidSchema }) }, async (tx, data, log) => {
    const capture = await visibleCapture(tx, actor, data.captureId);
    if (capture.state !== "failed") throw new UserError("Esta captura no falló");
    await tx.update(t.captures).set({ state: "pending", attempts: 0, error: null, nextAttemptAt: new Date() }).where(eq(t.captures.id, capture.id));
    await log("capture.retry", `${actor.name} volvió a mandar una captura a la IA`, capture.clientId);
    return null;
  });

/** El worker registra lo que devolvió la IA, o el fallo. */
export const recordExtraction = (
  db: Db,
  input:
    | { captureId: string; ok: true; proposals: Proposal[]; resolved: { itemId: string; quote: string }[]; clientId: string | null; model: string; inputTokens: number; outputTokens: number }
    | { captureId: string; ok: false; error: string },
) =>
  perform(db, null, { systemOnly: true, input, schema: z.object({ captureId: uuidSchema }).loose() }, async (tx, _data, log) => {
    const capture = await one(tx.select().from(t.captures).where(eq(t.captures.id, input.captureId)), "No existe esa captura");
    if (capture.state !== "pending") return null;
    if (!input.ok) {
      const failed = capture.attempts >= MAX_CAPTURE_ATTEMPTS;
      await tx
        .update(t.captures)
        .set({ error: input.error.slice(0, 500), state: failed ? "failed" : "pending", nextAttemptAt: new Date(Date.now() + retryDelayMs(capture.attempts)) })
        .where(eq(t.captures.id, capture.id));
      if (failed) await log("capture.failed", `La IA no pudo procesar una captura después de ${capture.attempts} intentos`, capture.clientId);
      return null;
    }
    // Solo se guardan referencias que existen: la IA trabaja con claves, pero se verifica igual.
    const [clients, brands, people] = await Promise.all([
      tx.select({ id: t.clients.id }).from(t.clients),
      tx.select({ id: t.brands.id, clientId: t.brands.clientId }).from(t.brands),
      tx.select({ id: t.team.id }).from(t.team).where(eq(t.team.active, true)),
    ]);
    const clientIds = new Set(clients.map((row) => row.id));
    const brandClient = new Map(brands.map((row) => [row.id, row.clientId]));
    const teamIds = new Set(people.map((row) => row.id));
    if (input.proposals.length > 0) {
      await tx.insert(t.captureItems).values(
        input.proposals.map((proposal) => {
          const clientId = proposal.clientId && clientIds.has(proposal.clientId) ? proposal.clientId : null;
          const brandId = proposal.brandId && brandClient.get(proposal.brandId) === clientId ? proposal.brandId : null;
          return {
            captureId: capture.id,
            kind: proposal.kind,
            title: proposal.title,
            detail: proposal.detail,
            quote: proposal.quote,
            clientId,
            brandId,
            service: proposal.service,
            assigneeId: proposal.assigneeId && teamIds.has(proposal.assigneeId) ? proposal.assigneeId : null,
            dueDate: proposal.dueDate,
            state: proposal.aside ? ("copied" as const) : ("proposed" as const),
          };
        }),
      );
    }
    // Es solo un aviso: la propuesta sigue pendiente hasta que alguien la revise.
    for (const { itemId, quote } of input.resolved) {
      await tx
        .update(t.captureItems)
        .set({ resolvedQuote: quote, resolvedInId: capture.id })
        .where(and(eq(t.captureItems.id, itemId), eq(t.captureItems.state, "proposed"), eq(t.captureItems.kind, "task")));
    }
    const clientId = capture.clientId ?? (input.clientId && clientIds.has(input.clientId) ? input.clientId : null);
    await tx
      .update(t.captures)
      // De un mail sin nada para proponer no hace falta guardar el contenido.
      .set({ ...(input.proposals.length === 0 && PRIVATE_SOURCES.includes(capture.source) ? { body: "" } : {}), state: "done", error: null, clientId, model: input.model, inputTokens: input.inputTokens, outputTokens: input.outputTokens, processedAt: new Date() })
      .where(eq(t.captures.id, capture.id));
    const aside = input.proposals.filter((proposal) => proposal.aside).length;
    const forReview = input.proposals.length - aside;
    await log("capture.done", `La IA propuso ${forReview} ${forReview === 1 ? "elemento" : "elementos"} para revisar${aside ? ` y apartó ${aside} que no le toca a quien recibió el mail` : ""}`, clientId);
    return null;
  });

async function proposedItem(tx: Tx, actor: Actor, itemId: string) {
  const item = await one(tx.select().from(t.captureItems).where(eq(t.captureItems.id, itemId)), "No existe esa propuesta");
  await visibleCapture(tx, actor, item.captureId);
  if (item.state !== "proposed") throw new UserError("Esta propuesta ya se revisó");
  return item;
}

export const updateItem = (db: Db, actor: Actor, input: unknown) =>
  perform(
    db,
    actor,
    {
      input,
      schema: z.object({
        itemId: uuidSchema,
        kind: z.enum(["task", "decision"]).optional(),
        title: requiredText("el título", 300).optional(),
        detail: z.string().trim().max(2000, "El texto es demasiado largo").optional(),
        clientId: optionalUuid.optional(),
        brandId: optionalUuid.optional(),
        service: serviceSchema.optional(),
        assigneeId: optionalUuid.optional(),
        dueDate: optionalDate.optional(),
      }),
    },
    async (tx, data, log) => {
      const item = await proposedItem(tx, actor, data.itemId);
      const next = { ...item, ...Object.fromEntries(Object.entries(data).filter(([, value]) => value !== undefined)) } as typeof item;
      // Cambiar de cliente deja sin marca; con una sola marca, se elige esa.
      if (data.clientId !== undefined && data.clientId !== item.clientId) {
        next.brandId = null;
        if (next.clientId) {
          const brands = await tx.select({ id: t.brands.id }).from(t.brands).where(eq(t.brands.clientId, next.clientId));
          if (brands.length === 1) next.brandId = brands[0]!.id;
        }
      }
      if (next.brandId) {
        if (!next.clientId) throw new UserError("Elegí el cliente antes que la marca");
        await brandOfClient(tx, next.brandId, next.clientId);
      }
      if (next.assigneeId && data.assigneeId !== undefined) await activeTeamMember(tx, next.assigneeId);
      if (next.service && data.service !== undefined) await serviceOf(tx, next.service, { mustBeActive: next.service !== item.service });
      // Sin responsable elegido, se sugiere quien tiene ese servicio en esa marca.
      if (next.kind === "task" && !next.assigneeId && data.assigneeId === undefined && next.brandId && next.service) {
        const [owner] = await tx
          .select({ teamId: t.brandOwners.teamId })
          .from(t.brandOwners)
          .where(and(eq(t.brandOwners.brandId, next.brandId), eq(t.brandOwners.service, next.service)))
          .orderBy(asc(t.brandOwners.position))
          .limit(1);
        next.assigneeId = owner?.teamId ?? null;
      }
      if (next.kind === "decision") next.assigneeId = null;
      await tx
        .update(t.captureItems)
        .set({ kind: next.kind, title: next.title, detail: next.detail, clientId: next.clientId, brandId: next.brandId, service: next.service, assigneeId: next.assigneeId, dueDate: next.dueDate })
        .where(eq(t.captureItems.id, item.id));
      void log;
      return null;
    },
  );

async function approve(tx: Tx, actor: Actor, itemId: string, log: Log) {
  const item = await proposedItem(tx, actor, itemId);
  if (!item.clientId) throw new UserError("Elegí el cliente antes de aprobar");
  const name = await clientName(tx, item.clientId);
  const reviewed = { state: "approved" as const, reviewedById: actor.id, reviewedAt: new Date() };

  if (item.kind === "decision") {
    if (item.brandId) await brandOfClient(tx, item.brandId, item.clientId);
    const [capture] = await tx.select({ createdAt: t.captures.createdAt, receivedAt: t.captures.receivedAt }).from(t.captures).where(eq(t.captures.id, item.captureId));
    await tx.insert(t.decisions).values({
      clientId: item.clientId,
      brandId: item.brandId,
      title: item.title,
      detail: item.detail,
      decidedOn: todayInZone(undefined, capture?.receivedAt ?? capture?.createdAt ?? new Date()),
      captureItemId: item.id,
      createdById: actor.id,
    });
    await tx.update(t.captureItems).set(reviewed).where(eq(t.captureItems.id, item.id));
    await log("item.approve", `${actor.name} aprobó una decisión de ${name}: ${item.title}`, item.clientId);
    return { kind: "decision" as const };
  }

  if (!item.brandId) throw new UserError("Elegí la marca: es el proyecto del Tablero donde va la tarea");
  const brand = await brandOfClient(tx, item.brandId, item.clientId);
  if (!item.assigneeId) throw new UserError("Elegí quién se hace cargo de la tarea");
  const person = await activeTeamMember(tx, item.assigneeId);
  // Sin la conexión queda para pasarla a mano. Si falta un dato para enviarla, se avisa ya mismo.
  const connected = tableroReady();
  const problem = connected ? missingForTablero(brand, person) : null;
  await tx
    .update(t.captureItems)
    .set({ ...reviewed, ...(connected ? { tableroState: problem ? ("failed" as const) : ("queued" as const), tableroError: problem, tableroNextAt: new Date() } : {}) })
    .where(eq(t.captureItems.id, item.id));
  await log("item.approve", `${actor.name} aprobó una tarea para ${person.name} en ${brand.name}: ${item.title}`, item.clientId);
  return { kind: "task" as const, tablero: !connected ? ("manual" as const) : problem ? ("failed" as const) : ("queued" as const), problem };
}

export const approveItem = (db: Db, actor: Actor, input: unknown) =>
  perform(db, actor, { input, schema: z.object({ itemId: uuidSchema }) }, (tx, data, log) => approve(tx, actor, data.itemId, log));

/** Aprueba varias de una vez: o todas o ninguna. */
export const approveItems = (db: Db, actor: Actor, input: unknown) =>
  perform(db, actor, { input, schema: z.object({ itemIds: z.array(uuidSchema).min(1).max(100) }) }, async (tx, data, log) => {
    const problems: string[] = [];
    for (const itemId of new Set(data.itemIds)) {
      const result = await approve(tx, actor, itemId, log);
      if (result.kind === "task" && result.problem) problems.push(result.problem);
    }
    return { problems };
  });

/** «Ya está hecha»: no crea nada y no cuenta como una propuesta equivocada. */
export const markDone = (db: Db, actor: Actor, input: unknown) =>
  perform(db, actor, { input, schema: z.object({ itemId: uuidSchema }) }, async (tx, data, log) => {
    const item = await proposedItem(tx, actor, data.itemId);
    if (item.kind !== "task") throw new UserError("Solo una tarea puede estar hecha");
    await tx.update(t.captureItems).set({ state: "done", reviewedById: actor.id, reviewedAt: new Date() }).where(eq(t.captureItems.id, item.id));
    await log("item.done", `${actor.name} marcó como ya hecha «${item.title}»`, item.clientId);
    return null;
  });

/** «Todavía falta»: saca el aviso de que parecía resuelta. */
export const keepItem = (db: Db, actor: Actor, input: unknown) =>
  perform(db, actor, { input, schema: z.object({ itemId: uuidSchema }) }, async (tx, data) => {
    const item = await proposedItem(tx, actor, data.itemId);
    await tx.update(t.captureItems).set({ resolvedQuote: null, resolvedInId: null }).where(eq(t.captureItems.id, item.id));
    return null;
  });

/** Vuelve a poner para revisar algo descartado, marcado como hecho o apartado por estar en copia. Lo aprobado no vuelve: ya creó algo. */
export const restoreItem = (db: Db, actor: Actor, input: unknown) =>
  perform(db, actor, { input, schema: z.object({ itemId: uuidSchema }) }, async (tx, data, log) => {
    const item = await one(tx.select().from(t.captureItems).where(eq(t.captureItems.id, data.itemId)).for("update"), "No existe esa propuesta");
    await visibleCapture(tx, actor, item.captureId);
    if (item.state !== "discarded" && item.state !== "done" && item.state !== "copied") throw new UserError("Esto ya está para revisar o ya se aprobó");
    await tx.update(t.captureItems).set({ state: "proposed", reviewedById: null, reviewedAt: null, resolvedQuote: null, resolvedInId: null }).where(eq(t.captureItems.id, item.id));
    await log("item.restore", `${actor.name} volvió a poner para revisar «${item.title}»`, item.clientId);
    return null;
  });

/** Dato de Turm OS que falta para poder crear la tarea en el Tablero, o null si está todo. */
export function missingForTablero(brand: { name: string; tableroKey: string | null } | null, person: { name: string; email: string | null } | null): string | null {
  if (!brand) return "La tarea quedó sin marca";
  if (!brand.tableroKey) return `Falta la clave del proyecto del Tablero en la marca ${brand.name}`;
  if (!person) return "La tarea quedó sin responsable";
  if (!person.email) return `Falta el correo del Tablero de ${person.name} en Equipo`;
  return null;
}

/** Manda (o vuelve a mandar) al Tablero tareas ya aprobadas. Repetirlo no duplica: el Tablero reconoce cada una. */
export const sendToTablero = (db: Db, actor: Actor, input: unknown) =>
  perform(db, actor, { input, schema: z.object({ itemIds: z.array(uuidSchema).min(1).max(100) }) }, async (tx, data, log) => {
    if (!tableroReady()) throw new UserError("La conexión con el Tablero no está activada");
    const items = await tx
      .update(t.captureItems)
      .set({ tableroState: "queued", tableroAttempts: 0, tableroError: null, tableroNextAt: new Date() })
      .where(and(inArray(t.captureItems.id, data.itemIds), eq(t.captureItems.kind, "task"), eq(t.captureItems.state, "approved"), isNull(t.captureItems.loadedAt)))
      .returning({ title: t.captureItems.title, clientId: t.captureItems.clientId });
    if (items.length === 0) throw new UserError("Esa tarea ya está en el Tablero");
    await log("item.send", `${actor.name} mandó ${items.length === 1 ? `«${items[0]!.title}»` : `${items.length} tareas`} al Tablero`, items[0]!.clientId);
    return { queued: items.length };
  });

/** El worker registra qué respondió el Tablero. */
export const recordTableroResult = (
  db: Db,
  input: { itemId: string } & ({ ok: true; task: string; url: string } | { ok: false; error: string; retry: boolean }),
) =>
  perform(db, null, { systemOnly: true, input, schema: z.object({ itemId: uuidSchema }).loose() }, async (tx, _data, log) => {
    const item = await one(tx.select().from(t.captureItems).where(eq(t.captureItems.id, input.itemId)).for("update"), "No existe esa tarea");
    if (input.ok) {
      await tx
        .update(t.captureItems)
        .set({ tableroState: "sent", tableroError: null, tableroTask: input.task, tableroUrl: input.url, loadedAt: item.loadedAt ?? new Date() })
        .where(eq(t.captureItems.id, item.id));
      await log("item.sent", `«${item.title}» quedó creada en el Tablero como ${input.task}`, item.clientId);
      return null;
    }
    // Si mientras tanto alguien la marcó como cargada a mano, el fallo ya no importa.
    if (item.tableroState !== "queued") return null;
    const failed = !input.retry || item.tableroAttempts >= MAX_TABLERO_ATTEMPTS;
    const error = input.error.slice(0, 500);
    await tx
      .update(t.captureItems)
      .set({ tableroState: failed ? "failed" : "queued", tableroError: error, tableroNextAt: new Date(Date.now() + retryDelayMs(item.tableroAttempts)) })
      .where(eq(t.captureItems.id, item.id));
    if (failed) await log("item.send_failed", `No se pudo crear «${item.title}» en el Tablero: ${error}`, item.clientId);
    return null;
  });

export const discardItems = (db: Db, actor: Actor, input: unknown) =>
  perform(db, actor, { input, schema: z.object({ itemIds: z.array(uuidSchema).min(1).max(100) }) }, async (tx, data, log) => {
    const items = await tx
      .update(t.captureItems)
      .set({ state: "discarded", reviewedById: actor.id, reviewedAt: new Date() })
      .where(and(inArray(t.captureItems.id, data.itemIds), eq(t.captureItems.state, "proposed"), inArray(t.captureItems.captureId, tx.select({ id: t.captures.id }).from(t.captures).where(visibleTo(actor)))))
      .returning({ id: t.captureItems.id, clientId: t.captureItems.clientId });
    if (items.length > 0) await log("item.discard", `${actor.name} descartó ${items.length} ${items.length === 1 ? "propuesta" : "propuestas"}`, items[0]!.clientId);
    return { discarded: items.length };
  });

/** Marca tareas aprobadas como ya cargadas en el Tablero (o lo deshace). */
export const setLoaded = (db: Db, actor: Actor, input: unknown) =>
  perform(db, actor, { input, schema: z.object({ itemIds: z.array(uuidSchema).min(1).max(100), loaded: z.boolean() }) }, async (tx, data, log) => {
    const items = await tx
      .update(t.captureItems)
      // A mano, sale de la cola de envío. Las que creó la conexión no se tocan: ya existen en el Tablero.
      .set({ ...(data.loaded ? { loadedAt: new Date(), loadedById: actor.id } : { loadedAt: null, loadedById: null }), tableroState: null, tableroError: null })
      .where(and(inArray(t.captureItems.id, data.itemIds), eq(t.captureItems.kind, "task"), eq(t.captureItems.state, "approved"), isNull(t.captureItems.tableroTask)))
      .returning({ id: t.captureItems.id, title: t.captureItems.title, clientId: t.captureItems.clientId });
    if (items.length === 0) throw new UserError("No hay tareas aprobadas para marcar");
    const what = items.length === 1 ? `«${items[0]!.title}»` : `${items.length} tareas`;
    await log(data.loaded ? "item.loaded" : "item.unloaded", data.loaded ? `${actor.name} pasó ${what} al Tablero` : `${actor.name} volvió a poner ${what} como pendiente de pasar al Tablero`, items[0]!.clientId);
    return { updated: items.length };
  });

// --- Notas de reuniones presenciales ---

const noteFields = {
  title: requiredText("el título", 200),
  meetingDate: z.iso.date("Fecha inválida"),
  attendees: optionalText(500),
  brandId: optionalUuid.default(null),
};

export const createNote = (db: Db, actor: Actor, input: unknown) =>
  perform(db, actor, { input, schema: z.object({ clientId: uuidSchema, ...noteFields }) }, async (tx, data, log) => {
    const name = await clientName(tx, data.clientId);
    if (data.brandId) await brandOfClient(tx, data.brandId, data.clientId);
    const [note] = await tx.insert(t.notes).values({ ...data, createdById: actor.id }).returning({ id: t.notes.id });
    await log("note.create", `${actor.name} abrió una nota de reunión con ${name}: ${data.title}`, data.clientId);
    return { noteId: note!.id };
  });

/** Guardado automático mientras se escribe: no deja registro en cada tecla. */
export const updateNote = (db: Db, actor: Actor, input: unknown) =>
  perform(
    db,
    actor,
    {
      input,
      schema: z.object({
        noteId: uuidSchema,
        title: noteFields.title.optional(),
        meetingDate: noteFields.meetingDate.optional(),
        attendees: z.string().trim().max(500, "El texto es demasiado largo").optional(),
        brandId: optionalUuid.optional(),
        body: z.string().max(MAX_CAPTURE_CHARS, "La nota es demasiado larga: dividila en dos").optional(),
      }),
    },
    async (tx, data) => {
      const note = await one(tx.select().from(t.notes).where(eq(t.notes.id, data.noteId)), "No existe esa nota");
      if (data.brandId) await brandOfClient(tx, data.brandId, note.clientId);
      const { noteId, ...fields } = data;
      await tx.update(t.notes).set({ ...fields, updatedAt: new Date() }).where(eq(t.notes.id, noteId));
      return { savedAt: new Date().toISOString() };
    },
  );

/** Manda la nota a la Captura: la IA propone tareas y decisiones como con cualquier texto. */
export const processNote = (db: Db, actor: Actor, input: unknown) =>
  perform(db, actor, { input, schema: z.object({ noteId: uuidSchema }) }, async (tx, data, log) => {
    const note = await one(tx.select().from(t.notes).where(eq(t.notes.id, data.noteId)), "No existe esa nota");
    if (note.body.trim().length < 20) throw new UserError("La nota está casi vacía: escribí lo que se habló antes de procesarla");
    const body = [note.attendees ? `Participantes: ${note.attendees}` : null, `Fecha de la reunión: ${note.meetingDate}`, "", note.body].filter((line) => line !== null).join("\n");
    const [capture] = await tx
      .insert(t.captures)
      .values({ source: "note", subject: note.title, body, clientId: note.clientId, brandId: note.brandId, createdById: actor.id })
      .returning({ id: t.captures.id });
    await tx.update(t.notes).set({ captureId: capture!.id, processedAt: new Date() }).where(eq(t.notes.id, note.id));
    await log("note.process", `${actor.name} mandó a la IA la nota «${note.title}»`, note.clientId);
    return { captureId: capture!.id };
  });

export const deleteNote = (db: Db, actor: Actor, input: unknown) =>
  perform(db, actor, { input, schema: z.object({ noteId: uuidSchema }) }, async (tx, data, log) => {
    const note = await one(tx.select().from(t.notes).where(eq(t.notes.id, data.noteId)), "No existe esa nota");
    await tx.delete(t.notes).where(eq(t.notes.id, note.id));
    await log("note.delete", `${actor.name} borró la nota «${note.title}»`, note.clientId);
    return null;
  });

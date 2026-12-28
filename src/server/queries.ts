import { and, asc, count, desc, eq, gte, inArray, isNotNull, isNull, notInArray, sql, sum } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { Db } from "@/db/client";
import * as t from "@/db/schema";
import { estimateCostUsd } from "@/domain/capture";
import { todayInZone } from "@/domain/text";
import type { Actor } from "./core";
import { visibleTo } from "./ops";

type Viewer = Pick<Actor, "id" | "role">;

/** Lecturas para las páginas. Ninguna escribe. */

export async function dashboard(db: Db, viewer: Viewer) {
  const [[proposed], [toLoad], [processing], [failed], [clients], recent] = await Promise.all([
    db
      .select({ n: count() })
      .from(t.captureItems)
      .innerJoin(t.captures, eq(t.captureItems.captureId, t.captures.id))
      .where(and(eq(t.captureItems.state, "proposed"), visibleTo(viewer))),
    db
      .select({ n: count() })
      .from(t.captureItems)
      .where(and(eq(t.captureItems.kind, "task"), eq(t.captureItems.state, "approved"), isNull(t.captureItems.loadedAt))),
    db.select({ n: count() }).from(t.captures).where(and(eq(t.captures.state, "pending"), visibleTo(viewer))),
    db.select({ n: count() }).from(t.captures).where(and(eq(t.captures.state, "failed"), visibleTo(viewer))),
    db.select({ n: count() }).from(t.clients).where(and(eq(t.clients.active, true), eq(t.clients.internal, false))),
    db
      .select({ id: t.decisions.id, title: t.decisions.title, decidedOn: t.decisions.decidedOn, clientId: t.decisions.clientId, clientName: t.clients.name })
      .from(t.decisions)
      .innerJoin(t.clients, eq(t.decisions.clientId, t.clients.id))
      .orderBy(desc(t.decisions.decidedOn), desc(t.decisions.createdAt))
      .limit(6),
  ]);
  return { proposed: proposed!.n, toLoad: toLoad!.n, processing: processing!.n, failed: failed!.n, clients: clients!.n, recentDecisions: recent };
}


export async function clientList(db: Db) {
  const [clients, brands, lastDecision, pendingTasks] = await Promise.all([
    db.select().from(t.clients).orderBy(desc(t.clients.active), asc(t.clients.name)),
    db.select({ clientId: t.brands.clientId, name: t.brands.name, tableroKey: t.brands.tableroKey }).from(t.brands).orderBy(asc(t.brands.name)),
    db.select({ clientId: t.decisions.clientId, last: sql<string>`max(${t.decisions.decidedOn})` }).from(t.decisions).groupBy(t.decisions.clientId),
    db
      .select({ clientId: t.captureItems.clientId, n: count() })
      .from(t.captureItems)
      .where(and(eq(t.captureItems.kind, "task"), eq(t.captureItems.state, "approved"), isNull(t.captureItems.loadedAt)))
      .groupBy(t.captureItems.clientId),
  ]);
  return clients.map((client) => ({
    ...client,
    brands: brands.filter((brand) => brand.clientId === client.id),
    lastDecision: lastDecision.find((row) => row.clientId === client.id)?.last ?? null,
    toLoad: pendingTasks.find((row) => row.clientId === client.id)?.n ?? 0,
  }));
}

export async function clientDetail(db: Db, clientId: string) {
  const [client] = await db.select().from(t.clients).where(eq(t.clients.id, clientId));
  if (!client) return null;
  const brands = await db.select().from(t.brands).where(eq(t.brands.clientId, clientId)).orderBy(asc(t.brands.name));
  const brandIds = brands.map((brand) => brand.id);
  const [owners, decisions, tasks, history] = await Promise.all([
    brandIds.length ? db.select().from(t.brandOwners).where(inArray(t.brandOwners.brandId, brandIds)).orderBy(asc(t.brandOwners.position)) : Promise.resolve([]),
    db
      .select({ id: t.decisions.id, title: t.decisions.title, detail: t.decisions.detail, decidedOn: t.decisions.decidedOn, brandName: t.brands.name, fromCapture: sql<boolean>`${t.decisions.captureItemId} is not null` })
      .from(t.decisions)
      .leftJoin(t.brands, eq(t.decisions.brandId, t.brands.id))
      .where(eq(t.decisions.clientId, clientId))
      .orderBy(desc(t.decisions.decidedOn), desc(t.decisions.createdAt))
      .limit(100),
    db
      .select({ id: t.captureItems.id, title: t.captureItems.title, dueDate: t.captureItems.dueDate, loadedAt: t.captureItems.loadedAt, reviewedAt: t.captureItems.reviewedAt, brandName: t.brands.name, assigneeName: t.team.name, tableroState: t.captureItems.tableroState, tableroTask: t.captureItems.tableroTask, tableroUrl: t.captureItems.tableroUrl })
      .from(t.captureItems)
      .leftJoin(t.brands, eq(t.captureItems.brandId, t.brands.id))
      .leftJoin(t.team, eq(t.captureItems.assigneeId, t.team.id))
      .where(and(eq(t.captureItems.clientId, clientId), eq(t.captureItems.kind, "task"), eq(t.captureItems.state, "approved")))
      .orderBy(desc(t.captureItems.reviewedAt))
      .limit(30),
    db.select().from(t.activity).where(eq(t.activity.clientId, clientId)).orderBy(desc(t.activity.createdAt)).limit(30),
  ]);
  return { client, brands: brands.map((brand) => ({ ...brand, owners: owners.filter((owner) => owner.brandId === brand.id) })), decisions, tasks, history };
}

/** Opciones para los selectores: clientes con sus marcas y el equipo activo. */
export async function pickers(db: Db) {
  const [clients, brands, team, services] = await Promise.all([
    db.select({ id: t.clients.id, name: t.clients.name }).from(t.clients).where(eq(t.clients.active, true)).orderBy(asc(t.clients.name)),
    db.select({ id: t.brands.id, name: t.brands.name, clientId: t.brands.clientId, tableroKey: t.brands.tableroKey }).from(t.brands).orderBy(asc(t.brands.name)),
    db.select({ id: t.team.id, name: t.team.name }).from(t.team).where(eq(t.team.active, true)).orderBy(asc(t.team.name)),
    serviceList(db),
  ]);
  return { clients, brands, team, services };
}
export type Pickers = Awaited<ReturnType<typeof pickers>>;

const captureOrigin = {
  id: t.captures.id,
  subject: t.captures.subject,
  source: t.captures.source,
  createdAt: t.captures.createdAt,
  receivedAt: t.captures.receivedAt,
  mailbox: t.captures.mailbox,
  fromAddress: t.captures.fromAddress,
  sourceUrl: t.captures.sourceUrl, copied: t.captures.copied,
  clientId: t.captures.clientId,
};
const resolvedIn = alias(t.captures, "resolved_in");

/** Días que queda a mano lo apartado por estar en copia. */
export const COPIED_DAYS = 30;

export async function captureInbox(db: Db, viewer: Viewer) {
  const [waiting, failed, items, reviewed, copied] = await Promise.all([
    db.select({ id: t.captures.id, subject: t.captures.subject, attempts: t.captures.attempts, createdAt: t.captures.createdAt }).from(t.captures).where(and(eq(t.captures.state, "pending"), visibleTo(viewer))).orderBy(asc(t.captures.createdAt)),
    db.select({ id: t.captures.id, subject: t.captures.subject, error: t.captures.error, createdAt: t.captures.createdAt }).from(t.captures).where(and(eq(t.captures.state, "failed"), visibleTo(viewer))).orderBy(desc(t.captures.createdAt)),
    db
      .select({ item: t.captureItems, capture: captureOrigin, resolved: { fromAddress: resolvedIn.fromAddress, receivedAt: resolvedIn.receivedAt } })
      .from(t.captureItems)
      .innerJoin(t.captures, eq(t.captureItems.captureId, t.captures.id))
      .leftJoin(resolvedIn, eq(t.captureItems.resolvedInId, resolvedIn.id))
      .where(and(eq(t.captureItems.state, "proposed"), visibleTo(viewer)))
      .orderBy(desc(t.captures.createdAt), asc(t.captureItems.createdAt)),
    db
      .select({
        id: t.captureItems.id,
        kind: t.captureItems.kind,
        title: t.captureItems.title,
        state: t.captureItems.state,
        reviewedAt: t.captureItems.reviewedAt,
        clientId: t.captureItems.clientId,
        clientName: t.clients.name,
        assigneeName: t.team.name,
        loadedAt: t.captureItems.loadedAt,
        tableroState: t.captureItems.tableroState,
        tableroError: t.captureItems.tableroError,
        tableroTask: t.captureItems.tableroTask,
        tableroUrl: t.captureItems.tableroUrl,
        capture: captureOrigin,
      })
      .from(t.captureItems)
      .innerJoin(t.captures, eq(t.captureItems.captureId, t.captures.id))
      .leftJoin(t.clients, eq(t.captureItems.clientId, t.clients.id))
      .leftJoin(t.team, eq(t.captureItems.assigneeId, t.team.id))
      .where(and(notInArray(t.captureItems.state, ["proposed", "copied"]), visibleTo(viewer)))
      .orderBy(desc(t.captureItems.reviewedAt))
      .limit(12),
    db
      .select({ id: t.captureItems.id, title: t.captureItems.title, clientName: t.clients.name, capture: captureOrigin })
      .from(t.captureItems)
      .innerJoin(t.captures, eq(t.captureItems.captureId, t.captures.id))
      .leftJoin(t.clients, eq(t.captureItems.clientId, t.clients.id))
      .where(and(eq(t.captureItems.state, "copied"), gte(t.captures.createdAt, new Date(Date.now() - COPIED_DAYS * 86_400_000)), visibleTo(viewer)))
      .orderBy(desc(t.captures.createdAt), asc(t.captureItems.createdAt)),
  ]);
  type Row = (typeof items)[number];
  const groups: { capture: Row["capture"]; items: (Row["item"] & { resolved: Row["resolved"] })[] }[] = [];
  for (const row of items) {
    const item = { ...row.item, resolved: row.resolved };
    const group = groups.find((candidate) => candidate.capture.id === row.capture.id);
    if (group) group.items.push(item);
    else groups.push({ capture: row.capture, items: [item] });
  }
  return { waiting, failed, groups, reviewed, copied };
}
export type ReviewedItem = Awaited<ReturnType<typeof captureInbox>>["reviewed"][number];

/** Uso de la IA en el mes en curso, para ver cuánto cuesta. */
export async function captureUsageThisMonth(db: Db) {
  const start = new Date(`${todayInZone().slice(0, 8)}01T00:00:00-03:00`);
  const [row] = await db
    .select({ captures: count(), input: sum(t.captures.inputTokens), output: sum(t.captures.outputTokens) })
    .from(t.captures)
    .where(and(eq(t.captures.state, "done"), gte(t.captures.processedAt, start)));
  const input = Number(row?.input ?? 0);
  const output = Number(row?.output ?? 0);
  return { captures: row?.captures ?? 0, costUsd: estimateCostUsd(input, output) };
}

const loader = alias(t.users, "loader");

/** Tareas aprobadas: las que faltan pasar al Tablero y las últimas pasadas. */
export async function tasksForTablero(db: Db) {
  const base = db
    .select({
      id: t.captureItems.id,
      title: t.captureItems.title,
      detail: t.captureItems.detail,
      quote: t.captureItems.quote,
      dueDate: t.captureItems.dueDate,
      loadedAt: t.captureItems.loadedAt,
      reviewedAt: t.captureItems.reviewedAt,
      clientId: t.captureItems.clientId,
      clientName: t.clients.name,
      brandName: t.brands.name,
      tableroKey: t.brands.tableroKey,
      assigneeId: t.captureItems.assigneeId,
      assigneeName: t.team.name,
      source: t.captures.source,
      subject: t.captures.subject,
      loadedBy: loader.name,
      tableroState: t.captureItems.tableroState,
      tableroError: t.captureItems.tableroError,
    })
    .from(t.captureItems)
    .innerJoin(t.captures, eq(t.captureItems.captureId, t.captures.id))
    .leftJoin(t.clients, eq(t.captureItems.clientId, t.clients.id))
    .leftJoin(t.brands, eq(t.captureItems.brandId, t.brands.id))
    .leftJoin(t.team, eq(t.captureItems.assigneeId, t.team.id))
    .leftJoin(loader, eq(t.captureItems.loadedById, loader.id))
    .$dynamic();
  const approvedTask = and(eq(t.captureItems.kind, "task"), eq(t.captureItems.state, "approved"));
  const [pending, loaded] = await Promise.all([
    base.where(and(approvedTask, isNull(t.captureItems.loadedAt))).orderBy(asc(t.team.name), asc(t.captureItems.dueDate), asc(t.captureItems.reviewedAt)),
    db
      .select({ id: t.captureItems.id, title: t.captureItems.title, loadedAt: t.captureItems.loadedAt, brandName: t.brands.name, assigneeName: t.team.name, tableroTask: t.captureItems.tableroTask, tableroUrl: t.captureItems.tableroUrl })
      .from(t.captureItems)
      .leftJoin(t.brands, eq(t.captureItems.brandId, t.brands.id))
      .leftJoin(t.team, eq(t.captureItems.assigneeId, t.team.id))
      .where(and(approvedTask, isNotNull(t.captureItems.loadedAt)))
      .orderBy(desc(t.captureItems.loadedAt))
      .limit(20),
  ]);
  return { pending, loaded };
}

/** Todos los servicios, activos primero y en su orden. «Otro» queda al final. */
export async function serviceList(db: Db) {
  return db
    .select({ key: t.services.key, name: t.services.name, active: t.services.active })
    .from(t.services)
    .orderBy(desc(t.services.active), asc(t.services.position), asc(t.services.name));
}

export async function teamList(db: Db) {
  const [people, load] = await Promise.all([
    db.select().from(t.team).orderBy(desc(t.team.active), asc(t.team.name)),
    db
      .select({ teamId: t.brandOwners.teamId, n: count() })
      .from(t.brandOwners)
      .groupBy(t.brandOwners.teamId),
  ]);
  return people.map((person) => ({ ...person, services: load.find((row) => row.teamId === person.id)?.n ?? 0 }));
}

export async function userList(db: Db) {
  return db
    .select({ id: t.users.id, name: t.users.name, email: t.users.email, role: t.users.role, mustChangePassword: t.users.mustChangePassword, deactivatedAt: t.users.deactivatedAt, lockedUntil: t.users.lockedUntil })
    .from(t.users)
    .orderBy(asc(t.users.name));
}

export async function activityLog(db: Db, limit = 200) {
  return db.select().from(t.activity).orderBy(desc(t.activity.createdAt)).limit(limit);
}

export async function noteList(db: Db, clientId?: string) {
  return db
    .select({ id: t.notes.id, title: t.notes.title, meetingDate: t.notes.meetingDate, processedAt: t.notes.processedAt, updatedAt: t.notes.updatedAt, clientId: t.notes.clientId, clientName: t.clients.name, brandName: t.brands.name })
    .from(t.notes)
    .innerJoin(t.clients, eq(t.notes.clientId, t.clients.id))
    .leftJoin(t.brands, eq(t.notes.brandId, t.brands.id))
    .where(clientId ? eq(t.notes.clientId, clientId) : undefined)
    .orderBy(desc(t.notes.meetingDate), desc(t.notes.createdAt))
    .limit(100);
}

export async function noteDetail(db: Db, noteId: string) {
  const [row] = await db
    .select({ note: t.notes, clientName: t.clients.name, captureState: t.captures.state })
    .from(t.notes)
    .innerJoin(t.clients, eq(t.notes.clientId, t.clients.id))
    .leftJoin(t.captures, eq(t.notes.captureId, t.captures.id))
    .where(eq(t.notes.id, noteId));
  return row ?? null;
}

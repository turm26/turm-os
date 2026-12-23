import { and, asc, eq, isNull, lte, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import * as t from "@/db/schema";
import { tableroDescription } from "@/domain/capture";
import { missingForTablero, recordTableroResult } from "./ops";
import { createTableroTask, tableroDirectory, type TableroAnswer } from "./tablero-api";

/** Envío al Tablero de las tareas aprobadas (worker) y revisión de los vínculos. */

/**
 * Manda las tareas en cola. Cada una se reserva en una transacción corta y el pedido va fuera
 * de ella. Si la respuesta se pierde, el reintento lleva el mismo identificador y no duplica.
 * Devuelve cuántas procesó.
 */
export async function sendQueuedTasks(db: Db, limit = 20): Promise<number> {
  let sent = 0;
  for (; sent < limit; sent++) {
    const itemId = await db.transaction(async (tx) => {
      const [row] = await tx
        .select({ id: t.captureItems.id })
        .from(t.captureItems)
        .where(and(eq(t.captureItems.tableroState, "queued"), isNull(t.captureItems.loadedAt), lte(t.captureItems.tableroNextAt, new Date())))
        .orderBy(asc(t.captureItems.tableroNextAt))
        .limit(1)
        .for("update", { skipLocked: true });
      if (!row) return null;
      await tx
        .update(t.captureItems)
        .set({ tableroAttempts: sql`${t.captureItems.tableroAttempts} + 1`, tableroNextAt: new Date(Date.now() + 2 * 60_000) })
        .where(eq(t.captureItems.id, row.id));
      return row.id;
    });
    if (!itemId) break;
    const result = await sendTask(db, itemId);
    await recordTableroResult(db, result.ok ? { itemId, ok: true, task: result.data.key, url: result.data.url } : { itemId, ok: false, error: result.message, retry: result.retry });
    // Si el Tablero no responde, no tiene sentido insistir ahora con las demás.
    if (!result.ok && result.retry) break;
  }
  return sent;
}

async function sendTask(db: Db, itemId: string): Promise<TableroAnswer<{ key: string; url: string }>> {
  // Los datos de la marca y la persona se leen ahora: así un reintento toma lo que se haya corregido.
  const [row] = await db
    .select({ item: t.captureItems, brand: t.brands, person: t.team, approver: { name: t.users.name, email: t.users.email }, source: t.captures.source, subject: t.captures.subject })
    .from(t.captureItems)
    .innerJoin(t.captures, eq(t.captureItems.captureId, t.captures.id))
    .leftJoin(t.brands, eq(t.captureItems.brandId, t.brands.id))
    .leftJoin(t.team, eq(t.captureItems.assigneeId, t.team.id))
    .leftJoin(t.users, eq(t.captureItems.reviewedById, t.users.id))
    .where(eq(t.captureItems.id, itemId));
  if (!row) return { ok: false, message: "La tarea ya no existe", retry: false };
  const { item, brand, person, approver } = row;
  const problem = missingForTablero(brand, person) ?? (approver ? null : "No se sabe quién aprobó la tarea");
  if (problem) return { ok: false, message: problem, retry: false };
  return createTableroTask({
    externalId: item.id,
    projectKey: brand!.tableroKey,
    title: item.title,
    description: tableroDescription({ detail: item.detail, quote: item.quote, source: row.source, subject: row.subject, approvedBy: approver!.name }),
    dueDate: item.dueDate,
    assigneeEmail: person!.email!,
    approvedByEmail: approver!.email,
  });
}

/** Compara marcas, equipo y cuentas de Turm OS con lo que hay en el Tablero. */
export async function checkTableroLinks(db: Db): Promise<{ ok: true; problems: { text: string; href: string }[] } | { ok: false; message: string }> {
  const [answer, brands, people, users] = await Promise.all([
    tableroDirectory(),
    db
      .select({ name: t.brands.name, tableroKey: t.brands.tableroKey, clientId: t.brands.clientId })
      .from(t.brands)
      .innerJoin(t.clients, eq(t.brands.clientId, t.clients.id))
      .where(eq(t.clients.active, true))
      .orderBy(asc(t.brands.name)),
    db.select({ name: t.team.name, email: t.team.email }).from(t.team).where(eq(t.team.active, true)).orderBy(asc(t.team.name)),
    db.select({ name: t.users.name, email: t.users.email }).from(t.users).where(isNull(t.users.deactivatedAt)).orderBy(asc(t.users.name)),
  ]);
  if (!answer.ok) return { ok: false, message: answer.message };
  const keys = new Set(answer.data.projects.map((project) => project.key));
  const emails = new Set(answer.data.people.map((person) => person.email?.toLowerCase()));
  const problems: { text: string; href: string }[] = [];
  for (const brand of brands) {
    const href = `/clientes/${brand.clientId}`;
    if (!brand.tableroKey) problems.push({ text: `La marca ${brand.name} no tiene la clave de su proyecto`, href });
    else if (!keys.has(brand.tableroKey)) problems.push({ text: `La marca ${brand.name} usa la clave ${brand.tableroKey}, que no es de un proyecto activo del Tablero`, href });
  }
  for (const person of people) {
    if (!person.email) problems.push({ text: `${person.name} no tiene cargado su correo del Tablero`, href: "/equipo" });
    else if (!emails.has(person.email)) problems.push({ text: `Nadie activo en el Tablero usa el correo de ${person.name} (${person.email})`, href: "/equipo" });
  }
  for (const user of users) {
    if (!emails.has(user.email)) problems.push({ text: `${user.name} aprueba con ${user.email}, que no es una cuenta activa del Tablero: sus tareas no se van a poder crear`, href: "/accesos" });
  }
  return { ok: true, problems };
}

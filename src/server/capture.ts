import { and, asc, desc, eq, lt, lte, ne, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import * as t from "@/db/schema";
import { toProposals, toResolved, type CaptureText, type ExtractionContext } from "@/domain/capture";
import { clientForAddress, todayInZone, type Service } from "@/domain/text";
import { isFromTeam } from "@/domain/mail";
import type { Extractor } from "./capture-ai";
import { currentWatchlist } from "./mail";
import { recordExtraction } from "./ops";

/** Lo que la IA necesita saber: clientes activos con sus marcas y responsables, y el equipo. */
export async function extractionContext(db: Db, fixedClientId: string | null, fixedBrandId: string | null = null): Promise<ExtractionContext> {
  const [clients, brands, owners, team, services] = await Promise.all([
    db.select({ id: t.clients.id, name: t.clients.name, active: t.clients.active }).from(t.clients).orderBy(asc(t.clients.name)),
    db.select({ id: t.brands.id, name: t.brands.name, clientId: t.brands.clientId }).from(t.brands).orderBy(asc(t.brands.name)),
    // Del último al primero: al armar el mapa por servicio, gana el principal (posición 0).
    db.select().from(t.brandOwners).orderBy(desc(t.brandOwners.position)),
    db.select({ id: t.team.id, name: t.team.name }).from(t.team).where(eq(t.team.active, true)).orderBy(asc(t.team.name)),
    db.select({ key: t.services.key, name: t.services.name }).from(t.services).where(eq(t.services.active, true)).orderBy(asc(t.services.position), asc(t.services.name)),
  ]);
  return {
    today: todayInZone(),
    fixedClientId,
    fixedBrandId,
    team,
    services,
    clients: clients
      .filter((client) => client.active || client.id === fixedClientId)
      .map((client) => ({
        id: client.id,
        name: client.name,
        brands: brands
          .filter((brand) => brand.clientId === client.id)
          .map((brand) => ({
            id: brand.id,
            name: brand.name,
            owners: Object.fromEntries(owners.filter((owner) => owner.brandId === brand.id).map((owner) => [owner.service, owner.teamId])) as Partial<Record<Service, string>>,
          })),
      })),
  };
}

/**
 * Procesa capturas pendientes. Cada una se reserva en una transacción corta (para que dos
 * workers no tomen la misma) y la IA se llama fuera de ella.
 */
export async function processPendingCaptures(extractor: Extractor, db: Db, limit = 5): Promise<number> {
  let processed = 0;
  for (; processed < limit; processed++) {
    const capture = await db.transaction(async (tx) => {
      const [row] = await tx
        .select()
        .from(t.captures)
        .where(and(eq(t.captures.state, "pending"), lte(t.captures.nextAttemptAt, new Date())))
        .orderBy(asc(t.captures.nextAttemptAt))
        .limit(1)
        .for("update", { skipLocked: true });
      if (!row) return null;
      // Mientras la IA responde, nadie más la toma.
      await tx
        .update(t.captures)
        .set({ attempts: sql`${t.captures.attempts} + 1`, nextAttemptAt: new Date(Date.now() + 10 * 60_000) })
        .where(eq(t.captures.id, row.id));
      return { ...row, attempts: row.attempts + 1 };
    });
    if (!capture) break;

    const clients = await db.select({ id: t.clients.id, domains: t.clients.domains }).from(t.clients).where(eq(t.clients.internal, false));
    const fixedClientId = capture.clientId ?? clientForAddress(capture.fromAddress, clients);
    const context = await extractionContext(db, fixedClientId, capture.brandId);
    const fromTeam = capture.source === "gmail" && capture.fromAddress !== null && isFromTeam(capture.fromAddress, await currentWatchlist(db));
    const previous = capture.threadKey
      ? await db
          .select({ title: t.captureItems.title })
          .from(t.captureItems)
          .innerJoin(t.captures, eq(t.captureItems.captureId, t.captures.id))
          .where(
            and(
              eq(t.captures.threadKey, capture.threadKey),
              ne(t.captures.id, capture.id),
              // Lo apartado nadie lo vio: si ahora se lo piden directo o contesta el cliente, se propone.
              capture.copied && fromTeam ? undefined : ne(t.captureItems.state, "copied"),
            ),
          )
          .orderBy(desc(t.captureItems.createdAt))
          .limit(40)
      : [];
    // Solo de la misma persona y de mails anteriores: uno viejo que se procesa tarde no resuelve nada.
    const open =
      capture.threadKey && capture.createdById && capture.receivedAt
        ? await db
            .select({ id: t.captureItems.id, title: t.captureItems.title })
            .from(t.captureItems)
            .innerJoin(t.captures, eq(t.captureItems.captureId, t.captures.id))
            .where(and(eq(t.captures.threadKey, capture.threadKey), eq(t.captures.createdById, capture.createdById), lt(t.captures.receivedAt, capture.receivedAt), eq(t.captureItems.state, "proposed"), eq(t.captureItems.kind, "task")))
            .orderBy(asc(t.captureItems.createdAt))
            .limit(25)
        : [];
    const [reader] = capture.copied && capture.createdById ? await db.select({ name: t.users.name }).from(t.users).where(eq(t.users.id, capture.createdById)) : [];
    try {
      const text: CaptureText = {
        source: capture.source,
        subject: capture.subject,
        body: capture.body,
        fromAddress: capture.fromAddress,
        receivedOn: capture.receivedAt ? todayInZone(undefined, capture.receivedAt) : null,
        alreadyProposed: previous.map((item) => item.title),
        open,
        copiedReader: reader?.name ?? null,
        fromTeam,
      };
      const result = await extractor(context, text);
      const proposals = toProposals(result.output, context, text);
      const clientId = fixedClientId ?? (proposals.length > 0 && proposals.every((proposal) => proposal.clientId === proposals[0]!.clientId) ? proposals[0]!.clientId : null);
      await recordExtraction(db, { captureId: capture.id, ok: true, proposals, resolved: toResolved(result.output, text), clientId, model: result.model, inputTokens: result.inputTokens, outputTokens: result.outputTokens });
    } catch (error) {
      console.error("Fallo al procesar una captura:", (error as Error).message);
      await recordExtraction(db, { captureId: capture.id, ok: false, error: (error as Error).message || "Error desconocido" });
    }
  }
  return processed;
}

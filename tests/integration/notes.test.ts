import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import * as t from "@/db/schema";
import type { ExtractionContext } from "@/domain/capture";
import type { Extractor } from "@/server/capture-ai";
import { processPendingCaptures } from "@/server/capture";
import * as ops from "@/server/ops";
import { captureInbox, noteList } from "@/server/queries";
import { freshWorld, must } from "../helpers/world";

let world: Awaited<ReturnType<typeof freshWorld>>;
beforeEach(async () => {
  world = await freshWorld();
});

describe("notas de reuniones presenciales", () => {
  it("se escribe, se guarda y al procesarla la IA propone con el cliente y la marca de la nota", async () => {
    const { db, memberActor: actor } = world;
    const clientId = must(await ops.createClient(db, actor, { name: "Grupo Sur" })).clientId;
    must(await ops.createBrand(db, actor, { clientId, name: "Sur Autos" }));
    const hogar = must(await ops.createBrand(db, actor, { clientId, name: "Sur Hogar" })).brandId;
    const other = must(await ops.createClient(db, actor, { name: "Acme" })).clientId;
    const otherBrand = must(await ops.createBrand(db, actor, { clientId: other, name: "Acme" })).brandId;

    expect(await ops.createNote(db, actor, { clientId, brandId: otherBrand, title: "Reunión", meetingDate: "2026-12-20" })).toEqual({ ok: false, message: "La marca no es de ese cliente" });
    const noteId = must(await ops.createNote(db, actor, { clientId, brandId: hogar, title: "Planificación de enero", meetingDate: "2026-12-20", attendees: "Marta, Lucas" })).noteId;

    expect(await ops.processNote(db, actor, { noteId })).toEqual({ ok: false, message: "La nota está casi vacía: escribí lo que se habló antes de procesarla" });
    must(await ops.updateNote(db, actor, { noteId, body: "## Temas\n- Presupuesto de Meta para enero\n- [ ] Mandar la propuesta de SEO el lunes" }));
    must(await ops.updateNote(db, actor, { noteId, title: "Planificación de enero (presencial)" }));

    const { captureId } = must(await ops.processNote(db, actor, { noteId }));
    const [capture] = await db.select().from(t.captures).where(eq(t.captures.id, captureId));
    expect(capture).toMatchObject({ source: "note", clientId, brandId: hogar, subject: "Planificación de enero (presencial)" });
    expect(capture!.body).toContain("Participantes: Marta, Lucas");
    expect(capture!.body).toContain("- [ ] Mandar la propuesta de SEO el lunes");

    const seen: ExtractionContext[] = [];
    const extractor: Extractor = async (context) => {
      seen.push(context);
      return { model: "fake", inputTokens: 10, outputTokens: 10, output: { client_key: null, resolved: [], items: [{ kind: "task", title: "Mandar la propuesta de SEO", detail: "", quote: "", brand_key: null, service: "seo", asks_copied: false, assignee_key: null, due_date: null }] } };
    };
    await processPendingCaptures(extractor, db);
    expect(seen[0]).toMatchObject({ fixedClientId: clientId, fixedBrandId: hogar });
    const [item] = (await captureInbox(db, world.ownerActor)).groups[0]!.items;
    // El cliente tiene dos marcas: sin la de la nota, la propuesta quedaría sin marca.
    expect(item).toMatchObject({ clientId, brandId: hogar });

    const [listed] = await noteList(db, clientId);
    expect(listed).toMatchObject({ title: "Planificación de enero (presencial)", brandName: "Sur Hogar" });
    expect(listed!.processedAt).not.toBeNull();

    must(await ops.deleteNote(db, actor, { noteId }));
    expect(await noteList(db)).toHaveLength(0);
  });
});

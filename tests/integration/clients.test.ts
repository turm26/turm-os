import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import * as t from "@/db/schema";
import * as ops from "@/server/ops";
import { freshWorld, must } from "../helpers/world";

let world: Awaited<ReturnType<typeof freshWorld>>;
beforeEach(async () => {
  world = await freshWorld();
});

describe("mover marcas y borrar clientes", () => {
  it("una marca pasa a otro cliente con sus decisiones y notas", async () => {
    const { db, memberActor: actor } = world;
    const atma = must(await ops.createClient(db, actor, { name: "ATMA" })).clientId;
    const newsan = must(await ops.createClient(db, actor, { name: "Newsan" })).clientId;
    const brand = must(await ops.createBrand(db, actor, { clientId: atma, name: "ATMA", tableroKey: "ATMA" })).brandId;
    must(await ops.createDecision(db, actor, { clientId: atma, brandId: brand, title: "Pausar Meta", decidedOn: "2026-12-20" }));

    expect(await ops.moveBrand(db, actor, { brandId: brand, clientId: atma })).toMatchObject({ ok: false });
    must(await ops.moveBrand(db, actor, { brandId: brand, clientId: newsan }));
    const [moved] = await db.select().from(t.brands).where(eq(t.brands.id, brand));
    expect(moved).toMatchObject({ clientId: newsan, tableroKey: "ATMA" });
    const decisions = await db.select().from(t.decisions).where(eq(t.decisions.brandId, brand));
    expect(decisions.map((row) => row.clientId)).toEqual([newsan]);

    // Otra marca con el mismo nombre en el destino no se pisa.
    const other = must(await ops.createBrand(db, actor, { clientId: atma, name: "ATMA" })).brandId;
    expect(await ops.moveBrand(db, actor, { brandId: other, clientId: newsan })).toMatchObject({ ok: false });
  });

  it("solo el propietario borra un cliente, y se borra con sus marcas y queda registrado", async () => {
    const { db, ownerActor, memberActor } = world;
    const clientId = must(await ops.createClient(db, memberActor, { name: "PHILCO" })).clientId;
    must(await ops.createBrand(db, memberActor, { clientId, name: "PHILCO", tableroKey: "PHILCO" }));

    expect(await ops.deleteClient(db, memberActor, { clientId })).toEqual({ ok: false, message: "Solo el propietario puede hacer esto" });
    must(await ops.deleteClient(db, ownerActor, { clientId }));
    expect(await db.select().from(t.clients).where(eq(t.clients.id, clientId))).toHaveLength(0);
    expect(await db.select().from(t.brands).where(eq(t.brands.clientId, clientId))).toHaveLength(0);
    const [entry] = await db.select().from(t.activity).where(eq(t.activity.action, "client.delete"));
    expect(entry?.summary).toContain("borró el cliente PHILCO y sus marcas PHILCO");
    expect(await ops.deleteClient(db, ownerActor, { clientId })).toMatchObject({ ok: false });
  });
});

import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import * as t from "@/db/schema";
import { extractionContext } from "@/server/capture";
import { clientList, dashboard } from "@/server/queries";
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

describe("varios responsables por servicio", () => {
  it("guarda varias personas en orden y sugiere a la principal", async () => {
    const { db, memberActor: actor } = world;
    const agus = must(await ops.createTeamMember(db, actor, { name: "Agustín", email: "" })).teamId;
    const vale = must(await ops.createTeamMember(db, actor, { name: "Valentina", email: "" })).teamId;
    const clientId = must(await ops.createClient(db, actor, { name: "Newsan" })).clientId;
    const brandId = must(await ops.createBrand(db, actor, { clientId, name: "PHILCO" })).brandId;
    const principal = async () => (await extractionContext(db, null)).clients[0]!.brands[0]!.owners.meta_ads;

    must(await ops.setBrandOwners(db, actor, { brandId, service: "meta_ads", teamIds: [vale, agus, vale] }));
    const rows = await db.select().from(t.brandOwners).where(eq(t.brandOwners.brandId, brandId));
    expect(rows.sort((a, b) => a.position - b.position).map((row) => row.teamId)).toEqual([vale, agus]);
    expect(await principal()).toBe(vale);

    must(await ops.setBrandOwners(db, actor, { brandId, service: "meta_ads", teamIds: [agus, vale] }));
    expect(await principal()).toBe(agus);

    must(await ops.setBrandOwners(db, actor, { brandId, service: "meta_ads", teamIds: [] }));
    expect(await principal()).toBeUndefined();
    const [entry] = await db.select().from(t.activity).where(eq(t.activity.summary, `${actor.name} puso a Valentina, Agustín a cargo de Meta Ads en PHILCO (principal: Valentina)`));
    expect(entry).toBeDefined();
  });
});

describe("servicios editables", () => {
  it("el propietario crea, renombra y desactiva servicios sin perder responsables", async () => {
    const { db, ownerActor, memberActor } = world;
    expect(await ops.createService(db, memberActor, { name: "Mercado Libre Ads" })).toEqual({ ok: false, message: "Solo el propietario puede hacer esto" });
    const { key } = must(await ops.createService(db, ownerActor, { name: "Mercado Libre Ads" }));
    expect(key).toBe("mercado_libre_ads");
    expect(await ops.createService(db, ownerActor, { name: "Mercado Libre Ads" })).toMatchObject({ ok: false });
    expect(must(await ops.createService(db, ownerActor, { name: "Mercado libre ads!" })).key).toBe("mercado_libre_ads_2");

    const agus = must(await ops.createTeamMember(db, memberActor, { name: "Agustín", email: "" })).teamId;
    const vale = must(await ops.createTeamMember(db, memberActor, { name: "Valentina", email: "" })).teamId;
    const clientId = must(await ops.createClient(db, memberActor, { name: "Enotek" })).clientId;
    const brandId = must(await ops.createBrand(db, memberActor, { clientId, name: "Enotek" })).brandId;
    must(await ops.setBrandOwners(db, memberActor, { brandId, service: key, teamIds: [agus] }));

    // La IA recibe el servicio nuevo con su nombre.
    expect((await extractionContext(db, null)).services).toContainEqual({ key, name: "Mercado Libre Ads" });

    must(await ops.updateService(db, ownerActor, { key, name: "MeLi Ads", active: false }));
    expect((await extractionContext(db, null)).services.map((service) => service.key)).not.toContain(key);
    // Desactivado: se conservan los responsables, no se suma gente, pero se puede quitar.
    expect(await db.select().from(t.brandOwners).where(eq(t.brandOwners.service, key))).toHaveLength(1);
    expect(await ops.setBrandOwners(db, memberActor, { brandId, service: key, teamIds: [agus, vale] })).toEqual({ ok: false, message: "El servicio MeLi Ads está desactivado" });
    must(await ops.setBrandOwners(db, memberActor, { brandId, service: key, teamIds: [] }));

    const log = (await db.select().from(t.activity).where(eq(t.activity.action, "service.update"))).map((row) => row.summary);
    expect(log).toEqual(["Lucas renombró el servicio Mercado Libre Ads a MeLi Ads y desactivó el servicio MeLi Ads"]);
  });
});

describe("clientes internos", () => {
  it("un cliente interno funciona igual pero no cuenta como cliente activo", async () => {
    const { db, memberActor: actor } = world;
    must(await ops.createClient(db, actor, { name: "Enotek" }));
    const turm = must(await ops.createClient(db, actor, { name: "Turm", internal: true })).clientId;
    must(await ops.createBrand(db, actor, { clientId: turm, name: "AI Solutions", tableroKey: "turm" }));
    expect((await dashboard(db, world.ownerActor)).clients).toBe(1);
    const list = await clientList(db);
    expect(list.filter((client) => client.internal).map((client) => client.name)).toEqual(["Turm"]);

    must(await ops.updateClient(db, actor, { clientId: turm, name: "Turm", active: true, internal: false }));
    expect((await dashboard(db, world.ownerActor)).clients).toBe(2);
  });
});

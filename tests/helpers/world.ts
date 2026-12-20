import { sql } from "drizzle-orm";
import { getDb } from "@/db/client";
import * as t from "@/db/schema";
import { hashPassword } from "@/server/auth";
import type { Actor } from "@/server/core";

/** Base vacía y dos cuentas: el propietario y un usuario común. */
export async function freshWorld() {
  const db = getDb();
  await db.execute(sql`truncate users, sessions, activity, team, clients, brands, brand_owners, captures, capture_items, decisions, notes cascade`);
  const passwordHash = await hashPassword("contraseña-de-prueba");
  const [owner] = await db.insert(t.users).values({ email: "lucas@example.com", name: "Lucas", role: "owner", passwordHash, mustChangePassword: false }).returning();
  const [member] = await db.insert(t.users).values({ email: "ana@example.com", name: "Ana", role: "member", passwordHash, mustChangePassword: false }).returning();
  const asActor = (user: typeof owner): Actor => ({ id: user!.id, name: user!.name, role: user!.role });
  return { db, owner: owner!, member: member!, ownerActor: asActor(owner), memberActor: asActor(member) };
}

export function must<T>(result: { ok: true; value: T } | { ok: false; message: string }): T {
  if (!result.ok) throw new Error(`Se esperaba éxito: ${result.message}`);
  return result.value;
}

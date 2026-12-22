import { sql } from "drizzle-orm";
import { getDb } from "@/db/client";
import * as t from "@/db/schema";
import { hashPassword } from "@/server/auth";
import type { Actor } from "@/server/core";

/** Base vacía y dos cuentas: el propietario y un usuario común. */
export async function freshWorld() {
  const db = getDb();
  await db.execute(sql`truncate users, sessions, activity, team, clients, brands, brand_owners, captures, capture_items, mail_accounts, mail_seen, decisions, notes, diagnostics cascade`);
  // Deja solo los servicios de fábrica, como quedan después de las migraciones.
  await db.execute(sql`delete from services where key not in ('google_ads', 'meta_ads', 'seo', 'geo', 'email', 'social', 'video_ai', 'web', 'other')`);
  await db.execute(sql`update services set active = true`);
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

import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema";

export type Db = NodePgDatabase<typeof schema>;
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

const globalForDb = globalThis as unknown as { pool?: Pool; db?: Db };

function getPool(): Pool {
  if (!globalForDb.pool) {
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString) throw new Error("Falta DATABASE_URL");
    globalForDb.pool = new Pool({ connectionString, max: 10, connectionTimeoutMillis: 5000 });
    // Un cliente inactivo que pierde la conexión no debe tumbar el proceso.
    globalForDb.pool.on("error", (error) => console.error("Error en el pool de Postgres:", error.message));
  }
  return globalForDb.pool;
}

export function getDb(): Db {
  globalForDb.db ??= drizzle(getPool(), { schema });
  return globalForDb.db;
}

export async function closeDb(): Promise<void> {
  await globalForDb.pool?.end();
  globalForDb.pool = undefined;
  globalForDb.db = undefined;
}

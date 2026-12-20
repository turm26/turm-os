import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";
import type { TestProject } from "vitest/node";
import { startPostgres } from "./postgres";

declare module "vitest" {
  export interface ProvidedContext {
    databaseUrl: string;
  }
}

export default async function setup(project: TestProject) {
  const postgres = await startPostgres(["app"]);
  const pool = new Pool({ connectionString: postgres.urlFor("app") });
  await migrate(drizzle(pool), { migrationsFolder: "drizzle" });
  await pool.end();
  project.provide("databaseUrl", postgres.urlFor("app"));
  return () => postgres.stop();
}

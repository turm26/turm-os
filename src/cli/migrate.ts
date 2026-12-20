import { migrate } from "drizzle-orm/node-postgres/migrator";
import { closeDb, getDb } from "@/db/client";

const MAX_ATTEMPTS = 30;

async function main() {
  for (let attempt = 1; ; attempt++) {
    try {
      await migrate(getDb(), { migrationsFolder: process.env.MIGRATIONS_DIR ?? "drizzle" });
      console.log("Migraciones aplicadas.");
      return;
    } catch (error) {
      const code = (error as { code?: string; cause?: { code?: string } }).cause?.code ?? (error as { code?: string }).code;
      const waiting = code === "ECONNREFUSED" || code === "57P03" || code === "ENOTFOUND";
      if (!waiting || attempt >= MAX_ATTEMPTS) throw error;
      console.log(`Esperando a la base de datos (${attempt}/${MAX_ATTEMPTS})...`);
      await new Promise((resolve) => setTimeout(resolve, 2000));
    }
  }
}

main()
  .catch((error) => {
    console.error("No se pudieron aplicar las migraciones:", error);
    process.exitCode = 1;
  })
  .finally(closeDb);

import { mkdtemp, rm } from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import EmbeddedPostgres from "embedded-postgres";

// La búsqueda necesita un locale UTF-8, igual que la imagen postgres:17 de Docker Compose.
const LOCALE = process.platform === "darwin" ? "en_US.UTF-8" : "C.UTF-8";

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as net.AddressInfo;
      server.close(() => resolve(port));
    });
  });
}

/** Postgres real, sin Docker, en un directorio temporal. Se borra al terminar. */
export async function startPostgres(databases: string[]): Promise<{ urlFor: (name: string) => string; stop: () => Promise<void> }> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "turmos-pg-"));
  const port = await freePort();
  const server = new EmbeddedPostgres({ databaseDir: dir, user: "postgres", password: "test", port, persistent: false, initdbFlags: ["--encoding=UTF8", `--locale=${LOCALE}`], onLog: () => undefined, onError: () => undefined });
  await server.initialise();
  await server.start();
  for (const name of databases) await server.createDatabase(name);
  return {
    urlFor: (name) => `postgres://postgres:test@127.0.0.1:${port}/${name}`,
    stop: async () => {
      await server.stop();
      await rm(dir, { recursive: true, force: true });
    },
  };
}

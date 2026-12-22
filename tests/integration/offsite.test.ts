import { execFile } from "node:child_process";
import { chmod, copyFile, mkdir, mkdtemp, readFile, readdir, rm, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as t from "@/db/schema";
import { checkRestored, offsiteStatus } from "@/server/backup-check";
import { seal } from "@/server/token-vault";
import { freshWorld } from "../helpers/world";

const exec = promisify(execFile);
let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "turmos-offsite-"));
});
afterEach(() => rm(dir, { recursive: true, force: true }));

/** Lógica del script con docker, age y rclone simulados; el recorrido real se prueba con Docker. */
describe("scripts/offsite-backup.sh", () => {
  const RCLONE = 'echo "$*" >> calls.txt; case "$1" in copyto) cp "$2" sent.age;; lsf) wc -c < sent.age;; esac';
  const status = () => path.join(dir, "data/offsite-status/ultimo-envio");
  const dump = () => path.join(dir, "data/backups/turmos-20261222-030000.dump");
  const calls = () => readFile(path.join(dir, "calls.txt"), "utf8").catch(() => "");

  async function setup({ rclone = RCLONE, docker = "exit 0", env = "OFFSITE_AGE_RECIPIENT=age1prueba\nMAIL_TOKEN_KEY=secreto\n" } = {}) {
    for (const folder of ["scripts", "bin", "data/backups"]) await mkdir(path.join(dir, folder), { recursive: true });
    await copyFile("scripts/offsite-backup.sh", path.join(dir, "scripts/offsite-backup.sh"));
    await writeFile(path.join(dir, ".env"), env);
    await writeFile(dump(), "copia");
    // age simulado: "cifra" copiando la entrada (último argumento) a la salida (-o).
    const stubs = { rclone, docker, age: 'cp "$5" "$4"; echo "$2" > recipient.txt' };
    for (const [name, body] of Object.entries(stubs)) {
      await writeFile(path.join(dir, "bin", name), `#!/bin/sh\n${body}\n`);
      await chmod(path.join(dir, "bin", name), 0o755);
    }
    return () => exec("sh", [path.join(dir, "scripts/offsite-backup.sh")], { env: { ...process.env, PATH: `${path.join(dir, "bin")}:${process.env.PATH}` } });
  }

  it("manda la base y el .env en un paquete, borra solo lo vencido y anota el envío", async () => {
    await (await setup())();
    const listed = await exec("tar", ["-tf", path.join(dir, "sent.age")]);
    expect(listed.stdout.split("\n").filter((line) => line && !line.endsWith("/")).sort()).toEqual(["turm-os/SHA256SUMS", "turm-os/base.dump", "turm-os/env", "turm-os/version"]);
    expect((await readFile(path.join(dir, "recipient.txt"), "utf8")).trim()).toBe("age1prueba");
    const log = await calls();
    expect(log).toContain("turm-os-drive:turm-os-copias/turmos-20261222-030000.tar.age");
    expect(log).toContain("delete turm-os-drive:turm-os-copias --min-age 30d --include turmos-*.tar.age");
    expect(log.indexOf("copyto")).toBeLessThan(log.indexOf("delete"));
    expect((await offsiteStatus(path.dirname(status()))).state).toBe("ok");
    expect(await readdir(path.dirname(status()))).toEqual(["ultimo-envio"]);
  });

  it.each([
    ["falla el envío", { rclone: 'echo "$*" >> calls.txt; exit 3' }],
    ["el paquete llega incompleto", { rclone: 'echo "$*" >> calls.txt; [ "$1" != lsf ] || echo 1' }],
    ["la copia local está dañada", { docker: "exit 1" }],
    ["falta la clave pública", { env: "OFFSITE_AGE_RECIPIENT=\n" }],
  ])("si %s, no borra nada de afuera ni anota el envío", async (_case, options) => {
    await expect((await setup(options))()).rejects.toThrow();
    expect(await calls()).not.toContain("delete");
    await expect(readFile(status(), "utf8")).rejects.toThrow();
  });

  it("sin una copia local reciente no toca nada", async () => {
    const run = await setup();
    const old = new Date(Date.now() - 2 * 86_400_000);
    await utimes(dump(), old, old);
    await expect(run()).rejects.toThrow("26 horas");
    expect(await calls()).toBe("");
  });
});

describe("aviso de la copia externa", () => {
  it("distingue al día, atrasada, nunca enviada y sin control", async () => {
    const now = Date.parse("2026-12-22T12:00:00Z");
    expect((await offsiteStatus(dir, now)).state).toBe("never");
    await writeFile(path.join(dir, "ultimo-envio"), "2026-12-22T04:30:00Z\n");
    expect((await offsiteStatus(dir, now)).state).toBe("ok");
    await writeFile(path.join(dir, "ultimo-envio"), "2026-12-19T04:30:00Z\n");
    expect((await offsiteStatus(dir, now)).state).toBe("stale");
    expect((await offsiteStatus("", now)).state).toBe("off");
  });
});

describe("revisión de una base restaurada", () => {
  it("exige que la clave de la copia abra los permisos de Gmail", async () => {
    const world = await freshWorld();
    process.env.MAIL_TOKEN_KEY = "ab".repeat(32);
    await world.db.insert(t.mailAccounts).values({ userId: world.ownerActor.id, email: "a@turm.test", refreshTokenEnc: seal("permiso", "a@turm.test") });
    expect(await checkRestored(world.db)).toMatchObject({ ok: true, mailboxes: [{ email: "a@turm.test", opens: true }] });
    process.env.MAIL_TOKEN_KEY = "cd".repeat(32);
    expect(await checkRestored(world.db)).toMatchObject({ ok: false, mailboxes: [{ email: "a@turm.test", opens: false }] });
  });
});

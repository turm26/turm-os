/**
 * Administración desde la terminal del servidor.
 *   crear-propietario <correo> <nombre>   Crea la primera cuenta (o una nueva) de propietario.
 *   restablecer <correo>                  Genera una contraseña temporal.
 *   verificar-copia                       Revisa una base restaurada (la usa scripts/offsite-restore.sh probar). No escribe nada.
 * La contraseña temporal se muestra una sola vez y se pide cambiarla al entrar.
 */
import { eq } from "drizzle-orm";
import { closeDb, getDb } from "@/db/client";
import * as t from "@/db/schema";
import { generateTemporaryPassword, hashPassword, normalizeEmail } from "@/server/auth";
import { checkRestored } from "@/server/backup-check";

async function main() {
  const [command, email, ...rest] = process.argv.slice(2);
  const db = getDb();
  if (command === "crear-propietario" && email && rest.length) {
    const password = generateTemporaryPassword();
    const name = rest.join(" ");
    await db.insert(t.users).values({ email: normalizeEmail(email), name, role: "owner", passwordHash: await hashPassword(password) });
    await db.insert(t.activity).values({ actorName: "Terminal del servidor", action: "user.create", summary: `Se creó la cuenta de propietario de ${name}` });
    console.log(`Cuenta creada. Contraseña temporal: ${password}`);
    return;
  }
  if (command === "restablecer" && email) {
    const password = generateTemporaryPassword();
    const [user] = await db
      .update(t.users)
      .set({ passwordHash: await hashPassword(password), mustChangePassword: true, failedLogins: 0, lockedUntil: null })
      .where(eq(t.users.email, normalizeEmail(email)))
      .returning({ id: t.users.id, name: t.users.name });
    if (!user) throw new Error("No hay una cuenta con ese correo");
    await db.delete(t.sessions).where(eq(t.sessions.userId, user.id));
    await db.insert(t.activity).values({ actorName: "Terminal del servidor", action: "user.reset_password", summary: `Se generó una contraseña temporal para ${user.name}` });
    console.log(`Contraseña temporal: ${password}`);
    return;
  }
  if (command === "verificar-copia") {
    const result = await checkRestored(db);
    for (const [name, total] of Object.entries(result.counts)) console.log(`  ${name}: ${total}`);
    console.log(`  Último movimiento registrado: ${result.lastActivity?.toISOString() ?? "ninguno"}`);
    for (const { email, opens } of result.mailboxes) console.log(`  Permiso de Gmail de ${email}: ${opens ? "se puede abrir" : "NO se puede abrir con la MAIL_TOKEN_KEY de la copia"}`);
    if (!result.ok) throw new Error("La copia se restauró, pero no alcanza para recuperar Turm OS.");
    return;
  }
  console.log("Uso:\n  admin crear-propietario <correo> <nombre>\n  admin restablecer <correo>\n  admin verificar-copia");
  process.exitCode = 1;
}

main()
  .catch((error) => {
    console.error((error as Error).message);
    process.exitCode = 1;
  })
  .finally(closeDb);

import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { and, eq, gt, lt, ne, sql } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "@/db/client";
import * as t from "@/db/schema";

const MIN_PASSWORD_LENGTH = 10;
const SESSION_DAYS = 30;
const MAX_FAILED_LOGINS = 8;
const LOCK_MINUTES = 15;

const SCRYPT = { N: 32_768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const KEY_LENGTH = 32;

export type User = typeof t.users.$inferSelect;

const derive = (password: string, salt: Buffer, options: { N: number; r: number; p: number; maxmem: number }) =>
  new Promise<Buffer>((resolve, reject) => {
    scrypt(password.normalize("NFKC"), salt, KEY_LENGTH, options, (error, key) => (error ? reject(error) : resolve(key)));
  });

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await derive(password, salt, SCRYPT);
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString("base64url")}$${key.toString("base64url")}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [scheme, N, r, p, salt, expected] = stored.split("$");
  if (scheme !== "scrypt" || !salt || !expected) return false;
  const wanted = Buffer.from(expected, "base64url");
  const key = await derive(password, Buffer.from(salt, "base64url"), { N: Number(N), r: Number(r), p: Number(p), maxmem: SCRYPT.maxmem });
  return key.length === wanted.length && timingSafeEqual(key, wanted);
}

/** Para un correo desconocido se hace el mismo trabajo: la demora no revela qué cuentas existen. */
let decoyHash: Promise<string> | undefined;
const decoy = () => (decoyHash ??= hashPassword(randomBytes(16).toString("hex")));

export const generateTemporaryPassword = () => randomBytes(12).toString("base64url");
const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");
export const normalizeEmail = (email: string) => email.trim().toLowerCase();

export const newPasswordSchema = z
  .string()
  .min(MIN_PASSWORD_LENGTH, `Debe tener al menos ${MIN_PASSWORD_LENGTH} caracteres`)
  .max(200, "Es demasiado larga");

// --- Sesiones ---

async function createSession(db: Db, userId: string): Promise<{ token: string; expiresAt: Date }> {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 86_400_000);
  await db.delete(t.sessions).where(lt(t.sessions.expiresAt, new Date()));
  await db.insert(t.sessions).values({ tokenHash: hashToken(token), userId, expiresAt });
  return { token, expiresAt };
}

/** Cuenta de una sesión válida. Una cuenta desactivada no entra aunque tenga sesión. */
export async function userFromSession(db: Db, token: string | undefined): Promise<User | null> {
  if (!token) return null;
  const [row] = await db
    .select({ user: t.users })
    .from(t.sessions)
    .innerJoin(t.users, eq(t.sessions.userId, t.users.id))
    .where(and(eq(t.sessions.tokenHash, hashToken(token)), gt(t.sessions.expiresAt, new Date())));
  return row && !row.user.deactivatedAt ? row.user : null;
}

export async function destroySession(db: Db, token: string): Promise<void> {
  await db.delete(t.sessions).where(eq(t.sessions.tokenHash, hashToken(token)));
}

// --- Inicio de sesión y contraseña ---

type LoginResult = { ok: true; token: string; expiresAt: Date; mustChangePassword: boolean } | { ok: false; message: string };

const BAD_LOGIN = "El correo o la contraseña no son correctos";

export async function logIn(db: Db, email: string, password: string): Promise<LoginResult> {
  const [user] = await db.select().from(t.users).where(eq(t.users.email, normalizeEmail(email)));
  if (!user || user.deactivatedAt) {
    await verifyPassword(password, await decoy());
    return { ok: false, message: BAD_LOGIN };
  }
  if (user.lockedUntil && user.lockedUntil > new Date()) {
    return { ok: false, message: `Demasiados intentos fallidos. Probá de nuevo en ${LOCK_MINUTES} minutos o pedile al propietario que restablezca tu contraseña.` };
  }
  if (!(await verifyPassword(password, user.passwordHash))) {
    const [updated] = await db
      .update(t.users)
      .set({ failedLogins: sql`${t.users.failedLogins} + 1` })
      .where(eq(t.users.id, user.id))
      .returning({ failedLogins: t.users.failedLogins });
    if (updated!.failedLogins >= MAX_FAILED_LOGINS) {
      await db
        .update(t.users)
        .set({ failedLogins: 0, lockedUntil: new Date(Date.now() + LOCK_MINUTES * 60_000) })
        .where(eq(t.users.id, user.id));
    }
    return { ok: false, message: BAD_LOGIN };
  }
  await db.update(t.users).set({ failedLogins: 0, lockedUntil: null }).where(eq(t.users.id, user.id));
  const session = await createSession(db, user.id);
  return { ok: true, ...session, mustChangePassword: user.mustChangePassword };
}

type ChangePasswordResult = { ok: true } | { ok: false; message: string };

/** Cambia la contraseña y cierra las demás sesiones de la cuenta; la actual sigue abierta. */
export async function changePassword(db: Db, user: User, currentToken: string, current: string, next: string): Promise<ChangePasswordResult> {
  const parsed = newPasswordSchema.safeParse(next);
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0]!.message };
  if (!(await verifyPassword(current, user.passwordHash))) return { ok: false, message: "La contraseña actual no es correcta" };
  if (current === next) return { ok: false, message: "La nueva contraseña debe ser distinta de la actual" };
  const passwordHash = await hashPassword(next);
  await db.transaction(async (tx) => {
    await tx.update(t.users).set({ passwordHash, mustChangePassword: false, failedLogins: 0, lockedUntil: null }).where(eq(t.users.id, user.id));
    await tx.delete(t.sessions).where(and(eq(t.sessions.userId, user.id), ne(t.sessions.tokenHash, hashToken(currentToken))));
    await tx.insert(t.activity).values({ actorId: user.id, actorName: user.name, action: "auth.password_changed", summary: `${user.name} cambió su contraseña` });
  });
  return { ok: true };
}

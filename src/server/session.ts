import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { cache } from "react";
import { getDb } from "@/db/client";
import { SESSION_COOKIE } from "@/domain/request-guard";
import { userFromSession, type User } from "./auth";

/** La cookie viaja solo por HTTPS cuando la app se publica con HTTPS. */
const secureCookie = () => (process.env.APP_URL ?? "").startsWith("https://");

export const sessionToken = async () => (await cookies()).get(SESSION_COOKIE)?.value;

/** Cuenta de la petición en curso, o null si no hay una sesión válida. */
export const currentUser = cache(async (): Promise<User | null> => userFromSession(getDb(), await sessionToken()));

/** Para páginas: sin sesión lleva al inicio de sesión; con contraseña temporal, a cambiarla. */
export async function requireUser(options: { allowTemporaryPassword?: boolean; ownerOnly?: boolean } = {}): Promise<User> {
  const user = await currentUser();
  if (!user) redirect("/login");
  if (user.mustChangePassword && !options.allowTemporaryPassword) redirect("/cuenta");
  if (options.ownerOnly && user.role !== "owner") notFound();
  return user;
}

export async function setSessionCookie(token: string, expiresAt: Date): Promise<void> {
  (await cookies()).set(SESSION_COOKIE, token, { httpOnly: true, sameSite: "lax", secure: secureCookie(), path: "/", expires: expiresAt });
}

export async function clearSessionCookie(): Promise<void> {
  (await cookies()).delete(SESSION_COOKIE);
}

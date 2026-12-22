import { randomBytes } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { STATE_COOKIE, appUrl, stateCookieOptions } from "@/server/mail-oauth";
import { consentUrl, googleReady } from "@/server/google";
import { currentUser } from "@/server/session";

export const dynamic = "force-dynamic";

/** Lleva a Google a elegir la cuenta y dar permiso de solo lectura. */
export async function GET(request: NextRequest) {
  const user = await currentUser();
  if (!user || user.mustChangePassword || user.role !== "owner") return NextResponse.redirect(appUrl("/"));
  if (!googleReady()) return NextResponse.redirect(appUrl("/correo?resultado=sin-configurar"));
  const state = randomBytes(32).toString("base64url");
  const response = NextResponse.redirect(consentUrl(state, request.nextUrl.searchParams.get("cuenta") ?? undefined));
  response.cookies.set(STATE_COOKIE, `${user.id}.${state}`, stateCookieOptions(600));
  return response;
}

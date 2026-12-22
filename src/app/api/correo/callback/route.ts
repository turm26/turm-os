import { timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { getDb } from "@/db/client";
import { actorOf } from "@/server/core";
import { exchangeCode, googleReady, mailboxAddress } from "@/server/google";
import { connectMailbox } from "@/server/mail";
import { STATE_COOKIE, appUrl, stateCookieOptions } from "@/server/mail-oauth";
import { currentUser } from "@/server/session";

export const dynamic = "force-dynamic";

function sameText(a: string, b: string): boolean {
  const [left, right] = [Buffer.from(a), Buffer.from(b)];
  return left.length === right.length && timingSafeEqual(left, right);
}

async function connect(request: NextRequest): Promise<string> {
  const user = await currentUser();
  if (!user || user.mustChangePassword || user.role !== "owner" || !googleReady()) return "error";
  const params = request.nextUrl.searchParams;
  // El state tiene que ser el que se le dio a esta persona en este navegador.
  const expected = request.cookies.get(STATE_COOKIE)?.value;
  if (!expected || !sameText(expected, `${user.id}.${params.get("state") ?? ""}`)) return "vencido";
  const code = params.get("code");
  if (!code) return params.get("error") === "access_denied" ? "cancelado" : "error";

  const grant = await exchangeCode(code);
  if (!grant.canRead) return "sin-permiso";
  if (!grant.refreshToken) return "error";
  const result = await connectMailbox(getDb(), actorOf(user), { email: await mailboxAddress(grant.accessToken), refreshToken: grant.refreshToken });
  return result.ok ? "conectada" : "error";
}

/** Google vuelve acá después de dar (o negar) el permiso. */
export async function GET(request: NextRequest) {
  const outcome = await connect(request).catch((error) => {
    console.error("Fallo al conectar una casilla:", (error as Error).message);
    return "error";
  });
  const response = NextResponse.redirect(appUrl(`/correo?resultado=${outcome}`));
  response.cookies.set(STATE_COOKIE, "", stateCookieOptions(0));
  return response;
}

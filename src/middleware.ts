import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE, isAllowedHost, isPublicPath, isSameOrigin, publicOrigin } from "@/domain/request-guard";

export function middleware(request: NextRequest) {
  const host = request.headers.get("host");
  if (!isAllowedHost(host, process.env.APP_URL)) {
    return new NextResponse("Host no permitido. Revisá APP_URL en .env.", { status: 403 });
  }
  if (request.method !== "GET" && request.method !== "HEAD" && !isSameOrigin(request.headers.get("origin"), host)) {
    return new NextResponse("Origen no permitido.", { status: 403 });
  }

  // Filtro rápido: la sesión se valida de verdad contra la base en cada página, ruta y acción.
  const { pathname, search } = request.nextUrl;
  if (isPublicPath(pathname) || request.cookies.has(SESSION_COOKIE)) return NextResponse.next();
  if (pathname.startsWith("/api/")) return NextResponse.json({ ok: false, message: "Iniciá sesión para continuar" }, { status: 401 });
  if (request.method !== "GET" && request.method !== "HEAD") return NextResponse.next();
  const login = new URL("/login", publicOrigin(host!, process.env.APP_URL));
  if (pathname !== "/") login.searchParams.set("next", `${pathname}${search}`);
  return NextResponse.redirect(login);
}

export const config = { matcher: "/((?!_next/static|_next/image|favicon.ico).*)" };

export const SESSION_COOKIE = "turmos_session";

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

function hostnameOf(host: string): string {
  return host.startsWith("[") ? host.slice(0, host.indexOf("]") + 1) : (host.split(":")[0] ?? "");
}

/**
 * Se rechazan cabeceras Host desconocidas para que una web maliciosa no pueda
 * alcanzar la app mediante DNS rebinding.
 */
export function isAllowedHost(host: string | null, appUrl: string | undefined): boolean {
  if (!host) return false;
  const name = hostnameOf(host.toLowerCase());
  if (LOOPBACK.has(name)) return true;
  try {
    return appUrl ? new URL(appUrl).hostname.toLowerCase() === name : false;
  } catch {
    return false;
  }
}

/** Una escritura debe venir de la propia app: el Origin, si lo hay, debe coincidir con Host. */
export function isSameOrigin(origin: string | null, host: string | null): boolean {
  if (!origin) return true;
  try {
    return new URL(origin).host.toLowerCase() === host?.toLowerCase();
  } catch {
    return false;
  }
}

/** Destino tras iniciar sesión: solo rutas de esta app, nunca otra web. */
export function safeNextPath(next: string | null | undefined): string {
  if (!next || !next.startsWith("/") || next.startsWith("//") || next.includes("\\")) return "/";
  return next;
}

/** Rutas accesibles sin sesión. */
export function isPublicPath(pathname: string): boolean {
  return pathname === "/login" || /^\/(encuesta|entrevista)\/[A-Za-z0-9_-]{10,100}$/.test(pathname) || pathname === "/api/health" || pathname === "/icon.svg" || pathname === "/robots.txt";
}

/** Origen que ve el navegador: detrás de un proxy, la URL interna de la petición no sirve para redirigir. */
export function publicOrigin(host: string, appUrl: string | undefined): string {
  try {
    if (appUrl && new URL(appUrl).host.toLowerCase() === host.toLowerCase()) return new URL(appUrl).origin;
  } catch {
    // APP_URL mal escrita: isAllowedHost ya solo deja pasar direcciones locales.
  }
  return `http://${host}`;
}

/** Piezas compartidas por las dos rutas de conexión con Google. */
export const STATE_COOKIE = "turmos_google_state";

export const appUrl = (path: string) => new URL(path, process.env.APP_URL ?? "http://localhost:3100");

/** lax: Google vuelve con una navegación común desde otro sitio y la cookie tiene que viajar. */
export const stateCookieOptions = (maxAge: number) => ({
  httpOnly: true,
  sameSite: "lax" as const,
  secure: (process.env.APP_URL ?? "").startsWith("https://"),
  path: "/api/correo",
  maxAge,
});

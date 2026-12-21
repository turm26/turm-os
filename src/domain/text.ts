/** Utilidades sin dependencias: fechas, dominios y servicios. */

export const APP_TIMEZONE = () => process.env.APP_TIMEZONE || "America/Argentina/Buenos_Aires";

/** Fecha de hoy (AAAA-MM-DD) en la zona horaria de la empresa. */
export function todayInZone(timeZone = APP_TIMEZONE(), now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

export function isIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

/** 2026-12-19 → 19/12/2026 */
export const formatDate = (value: string | null | undefined) => (value ? value.split("-").reverse().join("/") : "");

export function formatDateTime(at: Date, timeZone = APP_TIMEZONE()): string {
  return new Intl.DateTimeFormat("es-AR", { timeZone, day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(at);
}

/** Lista de dominios escrita a mano («acme.com, @acme.com.ar») → dominios limpios, sin repetir. */
export function parseDomains(raw: string): string[] {
  const found = raw
    .toLowerCase()
    .split(/[\s,;]+/)
    .map((part) => part.trim().replace(/^[a-z]+:\/\//, "").replace(/^.*@/, "").replace(/^www\./, "").replace(/\/.*$/, ""))
    .filter((part) => /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(part));
  return [...new Set(found)];
}

/** Dominio de una dirección («Ana <ana@acme.com>» → acme.com). */
export function domainOf(address: string | null | undefined): string | null {
  const match = address?.toLowerCase().match(/@([a-z0-9.-]+\.[a-z]{2,})/);
  return match?.[1] ?? null;
}

/**
 * Cliente al que pertenece un remitente: el que tenga ese dominio o uno del que sea subdominio.
 * Si dos clientes lo comparten no se elige ninguno: mejor preguntar que adivinar.
 */
export function clientForAddress(address: string | null | undefined, clients: { id: string; domains: string }[]): string | null {
  const domain = domainOf(address);
  if (!domain) return null;
  const matches = clients.filter((client) => parseDomains(client.domains).some((own) => domain === own || domain.endsWith(`.${own}`)));
  return matches.length === 1 ? matches[0]!.id : null;
}

/** Clave de un servicio de la tabla services (por ejemplo google_ads). */
export type Service = string;

/** Minutos que la IA suele tardar como máximo en leer algo en cola. */
export const AI_SLOW_MINUTES = 10;

/**
 * Si algo de la cola de la IA ya falló una vez o espera hace más de lo normal.
 * La app web no ve la clave de la IA (la tiene solo el worker), así que se mira la cola y no la configuración.
 */
export function aiLooksStuck(waiting: { attempts: number; since: Date | null }[], now = new Date()): boolean {
  return waiting.some((item) => item.attempts > 0 || (item.since !== null && now.getTime() - item.since.getTime() > AI_SLOW_MINUTES * 60_000));
}

import { EARLIER_MESSAGES } from "./capture";
import { domainOf, parseDomains } from "./text";

/** Lógica pura del correo: qué mails interesan, de qué cliente son y qué texto tienen. */

/** Remitentes de las notas que Gemini toma en Google Meet. Se puede cambiar con MEET_NOTES_SENDERS. */
export const DEFAULT_MEET_SENDERS = ["gemini-notes@google.com"];

/** Con estos dominios escribe cualquiera: filtrar por ellos traería correo que no es del cliente. */
const PUBLIC_DOMAINS = new Set(
  "gmail.com googlemail.com google.com hotmail.com hotmail.com.ar outlook.com outlook.com.ar outlook.es live.com live.com.ar msn.com yahoo.com yahoo.com.ar yahoo.es ymail.com icloud.com me.com mac.com aol.com proton.me protonmail.com gmx.com zoho.com fibertel.com.ar arnet.com.ar speedy.com.ar ciudad.com.ar".split(" "),
);

export interface MailClient {
  id: string;
  name: string;
  domains: string;
  /** Texto libre de la ficha: las direcciones que aparezcan ahí se reconocen una por una. */
  contact: string;
  active: boolean;
  internal: boolean;
}

export interface Watchlist {
  /** Dominio → clientes que lo tienen cargado (casi siempre uno). */
  domains: Map<string, string[]>;
  /** Dirección exacta de un contacto → clientes. Así entran los que escriben desde Gmail o Hotmail. */
  addresses: Map<string, string[]>;
  /** Dominios cargados que no se usan, con el motivo. */
  ignored: { clientName: string; domain: string; reason: string }[];
  /** Clientes activos cuyos mails no se van a reconocer. */
  unreachable: string[];
  /** Dominios y direcciones de Turm. */
  team: { domains: Set<string>; addresses: Set<string> };
}

/** Direcciones escritas en un texto libre, sin repetir. */
export const addressesInText = (text: string) => [...new Set(text.toLowerCase().match(/[a-z0-9][a-z0-9._%+-]*@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}/g) ?? [])];

/** Dominios y direcciones que se vigilan. Los propios quedan afuera: si no, entraría todo el correo de Turm. */
export function buildWatchlist(clients: MailClient[], ownAddresses: string[]): Watchlist {
  const ownExact = new Set(ownAddresses.map((address) => address.toLowerCase()));
  const own = new Set(ownAddresses.map(domainOf).filter((domain): domain is string => domain !== null && !PUBLIC_DOMAINS.has(domain)));
  for (const client of clients) if (client.internal) for (const domain of parseDomains(client.domains)) own.add(domain);

  const watchlist: Watchlist = { domains: new Map(), addresses: new Map(), ignored: [], unreachable: [], team: { domains: own, addresses: ownExact } };
  for (const client of clients) {
    if (!client.active || client.internal) continue;
    let usable = 0;
    for (const domain of parseDomains(client.domains)) {
      const reason = PUBLIC_DOMAINS.has(domain) ? "es un correo público" : own.has(domain) ? "es de Turm" : null;
      if (reason) {
        watchlist.ignored.push({ clientName: client.name, domain, reason });
        continue;
      }
      usable++;
      watchlist.domains.set(domain, [...(watchlist.domains.get(domain) ?? []), client.id]);
    }
    for (const address of addressesInText(client.contact)) {
      if (ownExact.has(address) || own.has(domainOf(address)!)) continue;
      usable++;
      watchlist.addresses.set(address, [...(watchlist.addresses.get(address) ?? []), client.id]);
    }
    if (usable === 0) watchlist.unreachable.push(client.name);
  }
  return watchlist;
}

const SENDERS_PER_QUERY = 15;

/** Búsquedas de Gmail: solo se pide lo que coincide, el resto del correo no se toca. */
export function gmailQueries(watchlist: Watchlist, meetSenders: string[], since: Date): string[] {
  const tail = `after:${Math.floor(since.getTime() / 1000)} -in:drafts -in:chats`;
  const senders = [
    ...[...watchlist.domains.keys()].sort(),
    // Una dirección cuyo dominio ya se busca no hace falta repetirla.
    ...[...watchlist.addresses.keys()].filter((address) => !watchlist.domains.has(domainOf(address)!)).sort(),
  ];
  const queries: string[] = [];
  for (let start = 0; start < senders.length; start += SENDERS_PER_QUERY) {
    const terms = senders.slice(start, start + SENDERS_PER_QUERY).flatMap((sender) => [`from:${sender}`, `to:${sender}`, `cc:${sender}`]);
    queries.push(`{${terms.join(" ")}} ${tail}`);
  }
  if (meetSenders.length) queries.push(`{${meetSenders.map((sender) => `from:${sender}`).join(" ")}} ${tail}`);
  return queries;
}

/** Direcciones de un encabezado («Ana <ana@acme.com>, luis@acme.com»), sin confundirse con lo que diga el nombre. */
export function addressesIn(header: string): string[] {
  const unquoted = header.replace(/"(?:[^"\\]|\\.)*"/g, "");
  return unquoted
    .split(",")
    .map((part) => (part.match(/<([^<>]+)>/)?.[1] ?? part).trim().toLowerCase())
    .filter((address) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address));
}

function clientsOf(address: string, watchlist: Watchlist): string[] {
  // Un contacto cargado por su dirección dice más que el dominio que comparte con otros.
  const exact = watchlist.addresses.get(address);
  if (exact) return exact;
  const domain = domainOf(address);
  if (!domain) return [];
  return [...watchlist.domains].filter(([own]) => domain === own || domain.endsWith(`.${own}`)).flatMap(([, clientIds]) => clientIds);
}

/**
 * Clientes que participan de un mail. Manda el remitente; si escribió alguien de Turm, los destinatarios.
 * related en false: la búsqueda lo trajo pero no es de ningún cliente, y se descarta sin guardar nada.
 */
export function matchClients(from: string, recipients: string[], watchlist: Watchlist): { related: boolean; clientId: string | null } {
  const bySender = new Set(clientsOf(from, watchlist));
  const found = bySender.size ? bySender : new Set(recipients.flatMap((address) => clientsOf(address, watchlist)));
  return { related: found.size > 0, clientId: found.size === 1 ? [...found][0]! : null };
}

/** Si lo escribió alguien de Turm: por el dominio, o por la dirección exacta de quien usa un correo público. */
export function isFromTeam(from: string, { team }: Watchlist): boolean {
  const address = addressesIn(from)[0];
  return address !== undefined && (team.addresses.has(address) || team.domains.has(domainOf(address) ?? ""));
}

/** Si la persona figura solo en copia. own son todas sus casillas: alcanza con que una sea destinataria directa. */
export function isCopied(from: string, to: string[], cc: string[], own: string[]): boolean {
  const mine = new Set(own.map((address) => address.toLowerCase()));
  return !mine.has(from) && !to.some((address) => mine.has(address)) && cc.some((address) => mine.has(address));
}

// --- Mensaje de la API de Gmail ---

export interface GmailPart {
  mimeType?: string;
  filename?: string;
  headers?: { name: string; value: string }[];
  body?: { data?: string };
  parts?: GmailPart[];
}
export interface GmailMessage {
  id: string;
  threadId: string;
  labelIds?: string[];
  internalDate?: string;
  payload?: GmailPart;
}

export const headerOf = (part: GmailPart | undefined, name: string) => part?.headers?.find((header) => header.name.toLowerCase() === name.toLowerCase())?.value ?? "";

/** Gmail suele entregar UTF-8 aunque el encabezado diga otra cosa: se prueba primero, y si no, lo declarado. */
function decodePart(part: GmailPart): string {
  const bytes = Buffer.from(part.body?.data ?? "", "base64url");
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    const charset = headerOf(part, "Content-Type").match(/charset="?([\w-]+)/i)?.[1] ?? "latin1";
    try {
      return new TextDecoder(charset).decode(bytes);
    } catch {
      return new TextDecoder("latin1").decode(bytes);
    }
  }
}

function textParts(part: GmailPart | undefined, type: string): string[] {
  if (!part || part.filename) return [];
  if (part.mimeType === type && part.body?.data) return [decodePart(part)];
  return (part.parts ?? []).flatMap((child) => textParts(child, type));
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", aacute: "á", eacute: "é", iacute: "í", oacute: "ó", uacute: "ú", ntilde: "ñ", Aacute: "Á", Eacute: "É", Iacute: "Í", Oacute: "Ó", Uacute: "Ú", Ntilde: "Ñ", uuml: "ü", iquest: "¿", iexcl: "¡", ndash: "–", mdash: "—", hellip: "…", bull: "•" };

export function htmlToText(html: string): string {
  return html
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<(style|script|head|title)\b[\s\S]*?<\/\1\s*>/gi, "")
    .replace(/\s+/g, " ")
    .replace(/<li\b[^>]*>/gi, "\n- ")
    .replace(/<br\b[^>]*>|<\/(?:p|div|tr|h[1-6]|ul|ol|table|blockquote)\s*>/gi, "\n")
    .replace(/<[^>]*>/g, "")
    .replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (match, code: string) => {
      if (!code.startsWith("#")) return ENTITIES[code] ?? match;
      const point = /^#x/i.test(code) ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : "";
    });
}

const tidy = (text: string) =>
  text
    .replace(/\r\n?/g, "\n")
    .replace(/[\u200b\u200c\u200d\ufeff\u034f]/g, "")
    .replace(/[ \t\u00a0]+$/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

export function messageText(message: GmailMessage): string {
  const plain = tidy(textParts(message.payload, "text/plain").join("\n"));
  return plain || tidy(textParts(message.payload, "text/html").map(htmlToText).join("\n"));
}

/** Documento de Google con las notas: el mismo en todas las casillas que reciben el aviso. */
export function notesDocId(message: GmailMessage): string | null {
  const all = [...textParts(message.payload, "text/html"), ...textParts(message.payload, "text/plain")].join("\n");
  return all.match(/docs\.google\.com\/document\/(?:u\/\d+\/)?d\/([A-Za-z0-9_-]{20,})/)?.[1] ?? null;
}

/** Separa lo nuevo de lo citado, para no volver a proponer lo de los mails anteriores. Un reenvío va entero. */
export function splitQuoted(text: string, subject: string): { fresh: string; quoted: string } {
  if (/^\s*(fwd?|rv|rm)\s*:/i.test(subject) || /^-{3,}\s*(forwarded message|mensaje reenviado)/im.test(text)) return { fresh: text, quoted: "" };
  const lines = text.split("\n");
  const cut = lines.findIndex((line, index) => {
    if (line.startsWith(">")) return true;
    if (/^-{2,}\s*(original message|mensaje original)/i.test(line)) return true;
    // «El lun, 21 dic 2026 a las 10:00, Ana (<ana@acme.com>) escribió:», a veces partido en varias líneas.
    if (/^(El|On)\s/.test(line) && /\d/.test(line) && /(escribió|wrote):\s*$/m.test(lines.slice(index, index + 3).join("\n"))) return true;
    return /^\*?(De|From):\*?\s/.test(line) && /^\*?(Enviado( el)?|Sent|Fecha|Date):/m.test(lines.slice(index + 1, index + 4).join("\n"));
  });
  if (cut < 0) return { fresh: text, quoted: "" };
  return { fresh: lines.slice(0, cut).join("\n").trim(), quoted: lines.slice(cut).join("\n").trim() };
}

const MAX_CONTEXT_CHARS = 3000;

/** Texto que se manda a la IA, o null si el mail no dice nada nuevo. */
export function captureBody(message: GmailMessage, subject: string, recipients: string): string | null {
  const { fresh, quoted } = splitQuoted(messageText(message), subject);
  if (!fresh) return null;
  return [
    recipients ? `Para: ${recipients.slice(0, 500)}\n` : null,
    fresh,
    quoted ? `\n${EARLIER_MESSAGES}\n${quoted.slice(0, MAX_CONTEXT_CHARS)}` : null,
  ]
    .filter((part) => part !== null)
    .join("\n");
}

/** Primer mensaje de la conversación según los encabezados estándar: no depende de la casilla. */
export function threadKeyOf(message: GmailMessage): string | null {
  const first = (header: string) => headerOf(message.payload, header).match(/<[^<>\s]+>/)?.[0];
  return first("References") ?? first("In-Reply-To") ?? first("Message-ID") ?? null;
}

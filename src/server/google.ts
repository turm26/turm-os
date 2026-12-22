import type { GmailMessage } from "@/domain/mail";
import { vaultReady } from "./token-vault";

/** Llamadas a Google. Un solo permiso, de solo lectura: no puede enviar, borrar ni marcar nada. */
export const GMAIL_SCOPE = "https://www.googleapis.com/auth/gmail.readonly";
const TIMEOUT_MS = 30_000;

/** El permiso ya no sirve y hay que volver a conectar la casilla. */
export class ReconnectError extends Error {}

export const googleReady = () => Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET) && vaultReady();

export const redirectUri = () => new URL("/api/correo/callback", process.env.APP_URL ?? "http://localhost:3100").toString();

export function consentUrl(state: string, loginHint?: string): string {
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.search = new URLSearchParams({
    client_id: process.env.GOOGLE_CLIENT_ID ?? "",
    redirect_uri: redirectUri(),
    response_type: "code",
    scope: GMAIL_SCOPE,
    access_type: "offline",
    // select_account deja elegir cuál de las cuentas se conecta; consent asegura un permiso duradero.
    prompt: "select_account consent",
    state,
    ...(loginHint ? { login_hint: loginHint } : {}),
  }).toString();
  return url.toString();
}

type TokenReply = { access_token?: string; refresh_token?: string; scope?: string; error?: string };

async function tokenRequest(fields: Record<string, string>): Promise<TokenReply> {
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    body: new URLSearchParams({ client_id: process.env.GOOGLE_CLIENT_ID ?? "", client_secret: process.env.GOOGLE_CLIENT_SECRET ?? "", ...fields }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const reply = (await response.json().catch(() => ({}))) as TokenReply;
  if (reply.error === "invalid_grant") throw new ReconnectError("Google ya no acepta el permiso de esta casilla");
  if (!response.ok || !reply.access_token) throw new Error(`Google no dio acceso (${reply.error ?? response.status})`);
  return reply;
}

export async function exchangeCode(code: string) {
  const reply = await tokenRequest({ grant_type: "authorization_code", code, redirect_uri: redirectUri() });
  return { accessToken: reply.access_token!, refreshToken: reply.refresh_token ?? null, canRead: (reply.scope ?? "").split(" ").includes(GMAIL_SCOPE) };
}

export const accessTokenFor = async (refreshToken: string) => (await tokenRequest({ grant_type: "refresh_token", refresh_token: refreshToken })).access_token!;

export async function revokeToken(refreshToken: string): Promise<boolean> {
  const response = await fetch("https://oauth2.googleapis.com/revoke", { method: "POST", body: new URLSearchParams({ token: refreshToken }), signal: AbortSignal.timeout(TIMEOUT_MS) }).catch(() => null);
  return response?.ok ?? false;
}

async function gmail<T>(accessToken: string, path: string, params: Record<string, string> = {}): Promise<T | null> {
  const query = new URLSearchParams(params).toString();
  const response = await fetch(`https://gmail.googleapis.com/gmail/v1/users/me/${path}${query ? `?${query}` : ""}`, { headers: { authorization: `Bearer ${accessToken}` }, signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (response.status === 404) return null;
  if (response.status === 401) throw new ReconnectError("Google ya no acepta el permiso de esta casilla");
  if (!response.ok) throw new Error(`Gmail respondió ${response.status}`);
  return (await response.json()) as T;
}

export async function mailboxAddress(accessToken: string): Promise<string> {
  const profile = await gmail<{ emailAddress?: string }>(accessToken, "profile");
  if (!profile?.emailAddress) throw new Error("Gmail no dijo de qué casilla se trata");
  return profile.emailAddress.toLowerCase();
}

/** Identificadores de los mails que coinciden, del más nuevo al más viejo. */
export async function searchMessages(accessToken: string, q: string): Promise<string[]> {
  const ids: string[] = [];
  let pageToken = "";
  do {
    const page: { messages?: { id: string }[]; nextPageToken?: string } | null = await gmail(accessToken, "messages", { q, maxResults: "500", ...(pageToken ? { pageToken } : {}) });
    ids.push(...(page?.messages ?? []).map((message) => message.id));
    pageToken = page?.nextPageToken ?? "";
  } while (pageToken);
  return ids;
}

/** Null si el mail se borró entre la búsqueda y la lectura. */
export const readMessage = (accessToken: string, id: string) => gmail<GmailMessage>(accessToken, `messages/${encodeURIComponent(id)}`, { format: "full" });

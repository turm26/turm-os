import { vi } from "vitest";
import type { GmailMessage } from "@/domain/mail";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const b64 = (text: string) => Buffer.from(text).toString("base64url");

export interface FakeMail {
  id: string;
  from: string;
  to?: string;
  cc?: string;
  subject?: string;
  text?: string;
  html?: string;
  messageId?: string;
  references?: string;
  at?: number;
}

function toMessage(mail: FakeMail): GmailMessage {
  const headers = Object.entries({ From: mail.from, To: mail.to, Cc: mail.cc, Subject: mail.subject, "Message-ID": mail.messageId, References: mail.references })
    .filter(([, value]) => value)
    .map(([name, value]) => ({ name, value: value! }));
  const parts = [
    ...(mail.text ? [{ mimeType: "text/plain", body: { data: b64(mail.text) } }] : []),
    ...(mail.html ? [{ mimeType: "text/html", body: { data: b64(mail.html) } }] : []),
  ];
  return { id: mail.id, threadId: `t-${mail.id}`, internalDate: String(mail.at ?? Date.now()), payload: { mimeType: "multipart/alternative", headers, parts } };
}

/** Google de mentira: el permiso «r:<casilla>» da acceso a los mails de esa casilla. */
export function fakeGoogle(mailboxes: Record<string, FakeMail[]>) {
  const state = { revoked: new Set<string>(), down: new Set<string>(), read: [] as string[], queries: [] as string[] };
  vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
    const url = new URL(input);
    if (url.host === "oauth2.googleapis.com") {
      const fields = init!.body as URLSearchParams;
      if (url.pathname === "/revoke") {
        state.revoked.add(fields.get("token")!.slice(2));
        return json({});
      }
      const email = fields.get("refresh_token")!.slice(2);
      return state.revoked.has(email) ? json({ error: "invalid_grant" }, 400) : json({ access_token: email });
    }
    const email = (init!.headers as Record<string, string>).authorization!.replace("Bearer ", "");
    if (state.down.has(email)) return json({}, 503);
    const mails = mailboxes[email] ?? [];
    const id = url.pathname.split("/messages/")[1];
    if (id) {
      state.read.push(`${email}:${id}`);
      return json(toMessage(mails.find((mail) => mail.id === id)!));
    }
    // Como Gmail: devuelve lo que coincide, del más nuevo al más viejo.
    const q = url.searchParams.get("q")!;
    state.queries.push(q);
    const terms = [...q.matchAll(/(from|to|cc):([^\s}]+)/g)];
    const hits = mails.filter((mail) => terms.some(([, field, value]) => (mail[field as "from" | "to" | "cc"] ?? "").includes(value!)));
    return json({ messages: hits.map((mail) => ({ id: mail.id })).reverse() });
  });
  return state;
}

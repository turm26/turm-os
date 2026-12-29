import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { addressesIn, buildWatchlist, captureBody, gmailQueries, htmlToText, isCopied, isFromTeam, matchClients, messageText, splitQuoted, type GmailMessage, type MailClient } from "@/domain/mail";
import { seal, unseal } from "@/server/token-vault";

const client = (id: string, domains: string, extra: Partial<MailClient> = {}): MailClient => ({ id, name: id, domains, contact: "", active: true, internal: false, ...extra });

describe("qué correo se mira", () => {
  const watchlist = buildWatchlist(
    [client("Acme", "acme.com\nacme.com.ar"), client("Sur", "sur.com"), client("SurBis", "sur.com"), client("Chico", "gmail.com"), client("Raro", "turm.com.ar"), client("Vacío", ""), client("Viejo", "viejo.com", { active: false }), client("Turm", "turm.digital", { internal: true })],
    ["lucas@turm.com.ar", "info@turm.com.ar"],
  );

  it("deja afuera correos públicos, los de Turm, los clientes inactivos y los internos", () => {
    expect([...watchlist.domains.keys()]).toEqual(["acme.com", "acme.com.ar", "sur.com"]);
    expect(watchlist.ignored.map((row) => row.domain)).toEqual(["gmail.com", "turm.com.ar"]);
    expect(watchlist.unreachable).toEqual(["Chico", "Raro", "Vacío"]);
  });

  it("reconoce la dirección exacta de un contacto, nunca todo gmail.com", () => {
    const list = buildWatchlist(
      [
        client("Nick", "", { contact: "Nick, NickTours@gmail.com / +591 700\nSocia: (ana.b@hotmail.com). Lo lleva agus@turm.com.ar o pablo@gmail.com" }),
        client("Acme", "acme.com"),
        client("Beta", "", { contact: "beta@acme.com" }),
        client("Viejo", "", { contact: "viejo@gmail.com", active: false }),
      ],
      ["lucas@turm.com.ar", "pablo@gmail.com"],
    );
    expect([...list.addresses.keys()]).toEqual(["nicktours@gmail.com", "ana.b@hotmail.com", "beta@acme.com"]);
    expect(list.unreachable).toEqual([]);
    expect(gmailQueries(list, [], new Date(0))[0]).toBe("{from:acme.com to:acme.com cc:acme.com from:ana.b@hotmail.com to:ana.b@hotmail.com cc:ana.b@hotmail.com from:nicktours@gmail.com to:nicktours@gmail.com cc:nicktours@gmail.com} after:0 -in:drafts -in:chats");
    expect(matchClients("nicktours@gmail.com", [], list)).toEqual({ related: true, clientId: "Nick" });
    expect(matchClients("lucas@turm.com.ar", ["ana.b@hotmail.com"], list)).toEqual({ related: true, clientId: "Nick" });
    expect(matchClients("beta@acme.com", [], list)).toEqual({ related: true, clientId: "Beta" });
    for (const other of ["otro@gmail.com", "xnicktours@gmail.com", "viejo@gmail.com"]) expect(matchClients(other, ["lucas@turm.com.ar"], list).related).toBe(false);
  });

  it("busca solo esos dominios y las notas de Meet", () => {
    const queries = gmailQueries(watchlist, ["gemini-notes@google.com"], new Date(1_000_000));
    expect(queries).toHaveLength(2);
    expect(queries[0]).toBe("{from:acme.com to:acme.com cc:acme.com from:acme.com.ar to:acme.com.ar cc:acme.com.ar from:sur.com to:sur.com cc:sur.com} after:1000 -in:drafts -in:chats");
    expect(gmailQueries(buildWatchlist([], []), [], new Date())).toEqual([]);
  });

  it("reconoce al cliente por el remitente o, si escribió Turm, por los destinatarios", () => {
    expect(matchClients("ana@ventas.acme.com", ["luis@sur.com"], watchlist)).toEqual({ related: true, clientId: "Acme" });
    expect(matchClients("lucas@turm.com.ar", ["ana@acme.com"], watchlist)).toEqual({ related: true, clientId: "Acme" });
    expect(matchClients("ana@sur.com", [], watchlist)).toEqual({ related: true, clientId: null });
    expect(matchClients("x@noacme.com", ["lucas@turm.com.ar"], watchlist)).toEqual({ related: false, clientId: null });
  });

  it("está en copia solo si ninguna casilla propia es destinataria directa ni remitente", () => {
    const own = ["lucas@turm.com.ar", "info@turm.com.ar"];
    expect(isCopied("ana@acme.com", ["agus@turm.com.ar"], ["lucas@turm.com.ar"], own)).toBe(true);
    expect(isCopied("ana@acme.com", ["info@turm.com.ar"], ["lucas@turm.com.ar"], own)).toBe(false);
    expect(isCopied("info@turm.com.ar", ["ana@acme.com"], ["lucas@turm.com.ar"], own)).toBe(false);
    expect(isCopied("ana@acme.com", ["equipo@turm.com.ar"], [], own)).toBe(false);
  });

  it("reconoce lo que escribió Turm, también desde un correo público cargado en Equipo", () => {
    const list = buildWatchlist([client("Acme", "acme.com")], ["lucas@turm.com.ar", "vale@gmail.com"]);
    expect(["Agustín <Agus@turm.com.ar>", "vale@gmail.com", "otra@gmail.com", "ana@acme.com"].map((from) => isFromTeam(from, list))).toEqual([true, true, false, false]);
  });

  it("no toma como dirección lo que diga el nombre", () => {
    expect(addressesIn('"ana@acme.com, Acme" <otro@malo.com>, luis@sur.com')).toEqual(["otro@malo.com", "luis@sur.com"]);
  });
});

describe("texto del mail", () => {
  const data = (text: string, encoding: BufferEncoding = "utf8") => Buffer.from(text, encoding).toString("base64url");

  it("separa lo nuevo de lo citado en Gmail, Outlook y con >", () => {
    expect(splitQuoted("Dale, avanzá.\n\nEl lun, 21 dic 2026 a las 10:00, Ana Pérez (<\nana@acme.com>) escribió:\n\n> Pausá la campaña", "Re: X").fresh).toBe("Dale, avanzá.");
    expect(splitQuoted("Ok\n\nDe: Ana <ana@acme.com>\nEnviado: lunes\nPara: Lucas\n\nHola", "RE: X").fresh).toBe("Ok");
    expect(splitQuoted("El 21 mandamos todo.\nDe: enero a marzo hay pauta.", "Plan")).toEqual({ fresh: "El 21 mandamos todo.\nDe: enero a marzo hay pauta.", quoted: "" });
  });

  it("un reenvío entra completo", () => {
    const text = "Mirá esto\n\n---------- Forwarded message ---------\nDe: Ana <ana@acme.com>\nDate: lun\n\n> Hola";
    expect(splitQuoted(text, "Fwd: X").fresh).toBe(text);
  });

  it("lee HTML cuando no hay texto plano y respeta los acentos en otra codificación", () => {
    expect(htmlToText("<style>p{}</style><p>Hola&nbsp;Ana &amp; Jos&eacute;</p><ul><li>Uno</li></ul>").trim()).toBe("Hola Ana & José\n\n- Uno");
    const message: GmailMessage = { id: "1", threadId: "1", payload: { mimeType: "text/plain", headers: [{ name: "Content-Type", value: "text/plain; charset=iso-8859-1" }], body: { data: data("campaña", "latin1") } } };
    expect(messageText(message)).toBe("campaña");
    message.payload!.body = { data: data("campaña") };
    expect(messageText(message)).toBe("campaña");
  });

  it("si solo hay texto citado no hay nada para mandar", () => {
    expect(captureBody({ id: "1", threadId: "1", payload: { mimeType: "text/plain", body: { data: data("> viejo") } } }, "Re: X", "")).toBeNull();
  });
});

describe("cifrado de permisos", () => {
  beforeEach(() => void (process.env.MAIL_TOKEN_KEY = "ab".repeat(32)));
  afterEach(() => void delete process.env.MAIL_TOKEN_KEY);

  it("solo se abre con la misma clave y para la misma casilla", () => {
    const sealed = seal("1//secreto", "lucas@turm.com.ar");
    expect(sealed).not.toContain("secreto");
    expect(unseal(sealed, "lucas@turm.com.ar")).toBe("1//secreto");
    expect(() => unseal(sealed, "info@turm.com.ar")).toThrow();
    process.env.MAIL_TOKEN_KEY = "cd".repeat(32);
    expect(() => unseal(sealed, "lucas@turm.com.ar")).toThrow();
  });
});

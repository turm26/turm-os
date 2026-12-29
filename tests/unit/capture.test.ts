import { describe, expect, it } from "vitest";
import { EARLIER_MESSAGES, buildUserPrompt, redactSecrets, senderName, taskForTablero, toProposals, toResolved, type ExtractionContext, type ExtractionOutput } from "@/domain/capture";

const context: ExtractionContext = {
  today: "2026-12-19",
  fixedClientId: null,
  team: [
    { id: "t-agus", name: "Agustín" },
    { id: "t-agos", name: "Agostina" },
  ],
  services: [
    { key: "google_ads", name: "Google Ads" },
    { key: "meta_ads", name: "Meta Ads" },
    { key: "seo", name: "SEO" },
  ],
  clients: [
    { id: "c-acme", name: "Acme", brands: [{ id: "b-acme", name: "Acme", owners: { meta_ads: "t-agus", seo: "t-agos" } }] },
    {
      id: "c-grupo",
      name: "Grupo Sur",
      brands: [
        { id: "b-sur1", name: "Sur Hogar", owners: {} },
        { id: "b-sur2", name: "Sur Autos", owners: { google_ads: "t-agus" } },
      ],
    },
  ],
};

const item = (over: Partial<ExtractionOutput["items"][number]> = {}): ExtractionOutput["items"][number] => ({
  kind: "task",
  title: "Ajustar presupuesto",
  detail: "",
  quote: "",
  brand_key: null,
  service: null,
  concerns: "other", assignee_key: null,
  due_date: null,
  ...over,
});

describe("propuestas", () => {
  it("con una sola marca la usa, y sugiere el responsable del servicio", () => {
    const [proposal] = toProposals({ client_key: "C1", resolved: [], items: [item({ service: "meta_ads" })] }, context);
    expect(proposal).toMatchObject({ clientId: "c-acme", brandId: "b-acme", assigneeId: "t-agus" });
  });

  it("respeta el responsable que nombra el texto", () => {
    const [proposal] = toProposals({ client_key: "c1", resolved: [], items: [item({ service: "meta_ads", concerns: "other", assignee_key: "p2" })] }, context);
    expect(proposal!.assigneeId).toBe("t-agos");
  });

  it("con varias marcas usa la que dice la IA, solo si es de ese cliente", () => {
    const [ok, wrong] = toProposals({ client_key: "C2", resolved: [], items: [item({ brand_key: "C2M2", service: "google_ads" }), item({ title: "Otra", brand_key: "C1M1" })] }, context);
    expect(ok).toMatchObject({ clientId: "c-grupo", brandId: "b-sur2", assigneeId: "t-agus" });
    expect(wrong).toMatchObject({ clientId: "c-grupo", brandId: null, assigneeId: null });
  });

  it("la marca de una nota se usa cuando la IA no nombra otra del mismo cliente", () => {
    const fixed = { ...context, fixedClientId: "c-grupo", fixedBrandId: "b-sur1" };
    const [own, named] = toProposals({ client_key: null, resolved: [], items: [item(), item({ title: "Otra", brand_key: "C2M2" })] }, fixed);
    expect(own!.brandId).toBe("b-sur1");
    expect(named!.brandId).toBe("b-sur2");
  });

  it("el cliente reconocido por dominio manda sobre lo que diga la IA", () => {
    const [proposal] = toProposals({ client_key: "C2", resolved: [], items: [item()] }, { ...context, fixedClientId: "c-acme" });
    expect(proposal).toMatchObject({ clientId: "c-acme", brandId: "b-acme" });
  });

  it("descarta repetidos, vacíos, claves inventadas y fechas inválidas; las decisiones no tienen responsable", () => {
    const proposals = toProposals(
      {
        client_key: "C9",
        resolved: [],
        items: [item({ due_date: "2026-02-30", concerns: "other", assignee_key: "P9" }), item({ title: "  ajustar presupuesto " }), item({ title: "  " }), item({ kind: "decision", title: "Pausar Google", concerns: "other", assignee_key: "P1" })],
      },
      context,
    );
    expect(proposals).toHaveLength(2);
    expect(proposals[0]).toMatchObject({ clientId: null, dueDate: null, assigneeId: null });
    expect(proposals[1]).toMatchObject({ kind: "decision", assigneeId: null });
  });

  it("el pedido marca el cliente conocido y tapa secretos", () => {
    const prompt = buildUserPrompt({ ...context, fixedClientId: "c-grupo" }, { source: "gmail", subject: "Accesos", body: "la contraseña: hunter22 y la tarjeta 4111 1111 1111 1111", fromAddress: "x@sur.com" });
    expect(prompt).toContain("C2: Grupo Sur (este texto es de este cliente)");
    expect(prompt).toContain("C2M2: Sur Autos");
    expect(prompt).not.toContain("hunter22");
    expect(prompt).toContain("[tarjeta oculta]");
    expect(redactSecrets("sk-ant-abcdefghijklmnopqrstuvwxyz")).toBe("[clave oculta]");
  });

  it("arma el texto para cargar en el Tablero", () => {
    const text = taskForTablero({ title: "Subir piezas", detail: "Para la campaña de enero", quote: "subí\nlas piezas", brandName: "Acme", tableroKey: "ACME", assigneeName: "Valentina", dueDate: "2026-12-23", source: "meet", subject: "Reunión" });
    expect(text).toBe("Subir piezas\n\nProyecto: ACME\nResponsable: Valentina\nVence: 23/12/2026\n\nPara la campaña de enero\n> subí las piezas\nOrigen: Notas de una reunión de Google Meet: Reunión");
  });
});

describe("lo que un mail posterior ya resolvió", () => {
  const capture = { source: "gmail" as const, subject: "Re: Informe", body: `Listo,  ya tenés\nel acceso.\n\n${EARLIER_MESSAGES}\n¿Nos pasan el acceso?`, open: [{ id: "a", title: "Dar acceso" }, { id: "b", title: "Mandar piezas" }] };
  const resolve = (key: string, quote: string) => toResolved({ client_key: null, items: [], resolved: [{ key, quote }] }, capture);

  it("acepta la frase aunque cambien espacios o mayúsculas, y solo claves de la lista", () => {
    expect(resolve("t1", "listo, ya tenés el acceso")).toEqual([{ itemId: "a", quote: "listo, ya tenés el acceso" }]);
    expect(resolve("T9", "listo, ya tenés el acceso")).toEqual([]);
    expect(resolve("Dar acceso", "listo, ya tenés el acceso")).toEqual([]);
  });

  it("no avisa si la frase es inventada, vacía o de un mensaje anterior", () => {
    for (const quote of ["Ya te lo mandé", " ", "¿Nos pasan el acceso?"]) expect(resolve("T1", quote)).toEqual([]);
  });

  it("saca el nombre de quien escribió", () => {
    expect(['"Flor Paz" <flor@acme.com>', "flor@acme.com", "<flor@acme.com>", null].map(senderName)).toEqual(["Flor Paz", "flor@acme.com", "flor@acme.com", ""]);
  });
});

describe("qué se aparta de la bandeja", () => {
  const aside = (concerns: ExtractionOutput["items"][number]["concerns"], mail: Parameters<typeof toProposals>[2]) => toProposals({ client_key: null, resolved: [], items: [item({ concerns })] }, context, mail)[0]!.aside;
  const team = (text: string, copiedReader: string | null = "Lucas") => ({ body: `Para: belu@acme.com, Lucas <lucas@turm.com.ar>\n\n${text}`, copiedReader, fromTeam: true });

  it("de un mail del equipo queda solo lo que nombra a quien está en copia", () => {
    expect(aside("copied_reader", team("¿Les gustaría un avatar?"))).toBe(true);
    expect(aside("copied_reader", team("Lucas te pasa el presupuesto"))).toBe(false);
    expect(aside("asked_client", team("Copio a Lucas. ¿Les gustaría un avatar?"))).toBe(true);
    expect(aside("copied_reader", team(`Dale\n${EARLIER_MESSAGES}\n> Lucas, ¿lo ves?`))).toBe(true);
  });

  it("como destinatario directo se aparta solo la consulta al cliente", () => {
    expect(aside("asked_client", team("¿Va con avatar?", null))).toBe(true);
    expect(aside("other", team("Mañana lo subo", null))).toBe(false);
    expect(aside("asked_client", { body: "¿Va con avatar?" })).toBe(false);
  });

  it("de un mail del cliente en copia queda la respuesta a Turm, si hay a qué responder", () => {
    const reply = { body: `Con avatar\n${EARLIER_MESSAGES}\n> ¿Va con avatar?`, copiedReader: "Lucas" };
    expect(aside("client_answer", reply)).toBe(false);
    expect(aside("other", reply)).toBe(true);
    expect(aside("client_answer", { ...reply, body: "Con avatar" })).toBe(true);
  });
});

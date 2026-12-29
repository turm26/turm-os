import type { Metadata } from "next";
import Link from "next/link";
import { AcceptAll, ProposalItem, ReviewHead } from "@/components/capture";
import { LiveRefresh, OpButton } from "@/components/kit";
import { getDb } from "@/db/client";
import { senderName } from "@/domain/capture";
import { aiLooksStuck, formatDateTime } from "@/domain/text";
import { mailboxList } from "@/server/mail";
import { COPIED_DAYS, captureInbox, captureUsageThisMonth, pickers, type ReviewedItem } from "@/server/queries";
import { requireUser } from "@/server/session";
import { tableroReady } from "@/server/tablero-api";

export const metadata: Metadata = { title: "Para revisar · Turm OS" };

type Capture = ReviewedItem["capture"];

/** De dónde salió, en palabras: «Mail de Flor», «Reunión por Meet». */
function originOf(capture: Capture): string {
  if (capture.source === "gmail") return `Mail de ${senderName(capture.fromAddress) || "un cliente"}`;
  return { meet: "Reunión por Meet", note: "Reunión presencial", manual: "Texto que pegaste" }[capture.source];
}
const whenOf = (capture: Capture) => formatDateTime(capture.receivedAt ?? capture.createdAt);

export default async function ReviewPage({ searchParams }: { searchParams: Promise<{ pegar?: string }> }) {
  const user = await requireUser();
  const db = getDb();
  const [{ pegar }, inbox, options, usage, mailboxes] = await Promise.all([searchParams, captureInbox(db, user), pickers(db), captureUsageThisMonth(db), user.role === "owner" ? mailboxList(db) : []]);
  const connected = tableroReady();
  const stuck = aiLooksStuck(inbox.waiting.map((capture) => ({ attempts: capture.attempts, since: capture.createdAt })));
  const total = inbox.groups.reduce((sum, group) => sum + group.items.length, 0);
  const broken = mailboxes.filter((mailbox) => mailbox.needsReconnect);
  const notSent = connected ? inbox.reviewed.filter((item) => item.tableroState === "failed" && !item.loadedAt) : [];
  // Lo ya revisado de un mail que todavía tiene pendientes se ve junto a ellos; el resto, al final.
  const openIds = new Set(inbox.groups.map((group) => group.capture.id));
  const earlier = inbox.reviewed.filter((item) => !openIds.has(item.capture.id));
  return (
    <>
      <ReviewHead
        summary={total === 0 ? "Está todo revisado. Lo nuevo de tus mails y reuniones aparece acá solo." : `${total} ${total === 1 ? "cosa" : "cosas"} que la IA encontró en tus mails y reuniones. Nada se crea sin tu aprobación.`}
        clients={options.clients}
        startOpen={pegar === "1"}
      />
      {(inbox.waiting.length > 0 || (connected && inbox.reviewed.some((item) => item.tableroState === "queued"))) && <LiveRefresh />}

      {broken.length > 0 && (
        <p className="notice">
          Dejó de entrar correo de {broken.map((mailbox) => mailbox.email).join(" y ")}. <Link href="/correo">Volvé a conectarla</Link> y sigue desde donde quedó.
        </p>
      )}
      {notSent.length > 0 && (
        <p className="notice">
          {notSent.length === 1 ? "Una tarea no se pudo crear" : `${notSent.length} tareas no se pudieron crear`} en el Tablero. <Link href="/tablero">Ver qué falta corregir</Link>
        </p>
      )}
      {inbox.waiting.length > 0 && (
        <p className={stuck ? "notice" : "hint"}>
          {stuck
            ? "La IA está tardando más de lo normal. Lo reintenta sola; si sigue así, revisá que el worker esté andando y tenga la clave de la IA."
            : `La IA está leyendo ${inbox.waiting.length === 1 ? `«${inbox.waiting[0]!.subject || "un texto"}»` : `${inbox.waiting.length} textos`}…`}
        </p>
      )}
      {inbox.failed.map((capture) => (
        <div key={capture.id} className="card stack" style={{ marginBottom: 18 }}>
          <div>
            <span className="pill coral">La IA no lo pudo leer</span> <b>{capture.subject || "Sin título"}</b>
          </div>
          <p className="faint">{capture.error}</p>
          <div className="row">
            <OpButton op="retryCapture" input={{ captureId: capture.id }} label="Reintentar" kind="solid" />
            <OpButton op="discardCapture" input={{ captureId: capture.id }} label="Descartar" kind="danger" />
          </div>
        </div>
      ))}

      {inbox.groups.map(({ capture, items }) => {
        const ready = items.filter((item) => item.clientId && !item.resolvedQuote && (item.kind === "decision" || (item.brandId && options.team.some((person) => person.id === item.assigneeId))));
        const client = options.clients.find((candidate) => candidate.id === capture.clientId);
        return (
          <section key={capture.id} className="source" aria-label={originOf(capture)}>
            <header>
              <SourceIcon source={capture.source} />
              <div>
                <h2>
                  {originOf(capture)}
                  {client && ` · ${client.name}`}
                </h2>
                <p>
                  {capture.subject && `«${capture.subject}» · `}
                  {whenOf(capture)}
                  {capture.mailbox && ` · llegó a ${capture.mailbox}`}
                  {capture.copied && " · estabas en copia"}
                </p>
              </div>
              {ready.length > 1 && <AcceptAll itemIds={ready.map((item) => item.id)} />}
              {items.length > 1 && <OpButton op="discardItems" input={{ itemIds: items.map((item) => item.id) }} label={`Descartar las ${items.length}`} done="Descartadas. Las podés recuperar más abajo" />}
              {capture.sourceUrl && (
                <a href={capture.sourceUrl} target="_blank" rel="noreferrer">
                  Ver original
                </a>
              )}
            </header>
            {items.map((item) => (
              <ProposalItem
                key={item.id}
                item={item}
                pickers={options}
                connected={connected}
                resolved={
                  item.resolvedQuote
                    ? { quote: item.resolvedQuote, where: item.resolved?.receivedAt ? `Mail de ${senderName(item.resolved.fromAddress)}, ${formatDateTime(item.resolved.receivedAt)}` : "En un mail posterior" }
                    : null
                }
              />
            ))}
            {inbox.reviewed
              .filter((item) => item.capture.id === capture.id)
              .map((item) => (
                <div key={item.id} className="reviewed">
                  <Outcome item={item} />
                </div>
              ))}
          </section>
        );
      })}

      {inbox.copied.length > 0 && (
        <details className="card" style={{ marginTop: 24 }}>
          <summary>
            <b>No te piden nada</b> ({inbox.copied.length})
          </summary>
          <p className="muted" style={{ marginTop: 10 }}>
            De mails donde estás solo en copia o donde el equipo le consulta algo al cliente, últimos {COPIED_DAYS} días. No hace falta que hagas nada con esto.
          </p>
          {inbox.copied.map((item) => (
            <div key={item.id} className="reviewed">
              <div className="row between">
                <span>{item.title}</span>
                <OpButton op="restoreItem" input={{ itemId: item.id }} label="Es para mí" done="Está arriba, para revisar" />
              </div>
              <span className="faint">
                {originOf(item.capture)}
                {item.clientName && ` · ${item.clientName}`} · {whenOf(item.capture)}
                {item.capture.sourceUrl && (
                  <>
                    {" · "}
                    <a href={item.capture.sourceUrl} target="_blank" rel="noreferrer">
                      Ver original
                    </a>
                  </>
                )}
              </span>
            </div>
          ))}
        </details>
      )}

      {earlier.length > 0 && (
        <section>
          <h2>Lo último que revisaste</h2>
          {earlier.map((item) => (
            <div key={item.id} className="reviewed">
              <Outcome item={item} />
              <span className="faint">
                {originOf(item.capture)}
                {item.clientName && ` · ${item.clientName}`} · {whenOf(item.capture)}
              </span>
            </div>
          ))}
        </section>
      )}
      <p className="faint" style={{ marginTop: 24 }}>
        Uso de la IA este mes: {usage.captures} {usage.captures === 1 ? "texto" : "textos"}, USD {usage.costUsd.toFixed(2)} aprox.
      </p>
    </>
  );
}

/** Qué pasó con una propuesta ya revisada. */
function Outcome({ item }: { item: ReviewedItem }) {
  if (item.state === "discarded" || item.state === "done")
    return (
      <div className="row between">
        <span>
          {item.state === "done" ? "✓ Ya estaba hecha" : "Descartada"}: {item.title}
        </span>
        <OpButton op="restoreItem" input={{ itemId: item.id }} label="Recuperar" done="Está de nuevo para revisar" />
      </div>
    );
  if (item.kind === "decision")
    return (
      <span>
        ✓ Guardado en la ficha de {item.clientId ? <Link href={`/clientes/${item.clientId}`}>{item.clientName}</Link> : "un cliente"}: {item.title}
      </span>
    );
  const forWhom = item.assigneeName ? ` para ${item.assigneeName}` : "";
  if (item.loadedAt)
    return (
      <span>
        ✓ En el Tablero{forWhom}: {item.title}{" "}
        {item.tableroUrl && (
          <a href={item.tableroUrl} target="_blank" rel="noreferrer">
            Abrir {item.tableroTask}
          </a>
        )}
      </span>
    );
  if (item.tableroState === "queued") return <span>Creándose en el Tablero{forWhom}: {item.title}</span>;
  return (
    <span>
      {item.tableroState === "failed" ? "No se pudo crear en el Tablero" : "Aprobada, falta pasarla al Tablero"}
      {forWhom}: {item.title} <Link href="/tablero">Ver</Link>
    </span>
  );
}

const ICONS: Record<Capture["source"], string> = {
  gmail: "M3 5h18v14H3zM3 6l9 7 9-7",
  meet: "M2 6h13v12H2zM15 11l7-4v10l-7-4z",
  note: "M8 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM2.5 19a5.5 5.5 0 0 1 11 0M16 11a2.5 2.5 0 1 0 0-5M16 14a5 5 0 0 1 5.5 5",
  manual: "M5 3h14v18H5zM9 8h6M9 12h6M9 16h3",
};
const SourceIcon = ({ source }: { source: Capture["source"] }) => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d={ICONS[source]} />
  </svg>
);

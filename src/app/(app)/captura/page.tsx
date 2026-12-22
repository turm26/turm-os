import type { Metadata } from "next";
import { CaptureForm, ProposalCard } from "@/components/capture";
import { LiveRefresh, OpButton } from "@/components/kit";
import { getDb } from "@/db/client";
import { SOURCE_LABEL } from "@/domain/capture";
import { aiLooksStuck, formatDateTime } from "@/domain/text";
import { captureInbox, captureUsageThisMonth, pickers } from "@/server/queries";
import { requireUser } from "@/server/session";

export const metadata: Metadata = { title: "Captura · Turm OS" };

export default async function CapturePage() {
  const user = await requireUser();
  const db = getDb();
  const [inbox, options, usage] = await Promise.all([captureInbox(db, user), pickers(db), captureUsageThisMonth(db)]);
  const stuck = aiLooksStuck(inbox.waiting.map((capture) => ({ attempts: capture.attempts, since: capture.createdAt })));
  return (
    <>
      <div className="head">
        <div>
          <h1>Captura</h1>
          <p>De los mails de clientes, las notas de Meet y lo que pegues acá, la IA propone tareas y decisiones, y vos aprobás. Nada se crea sin tu aprobación.</p>
        </div>
      </div>

      <div className="grid2" style={{ alignItems: "start" }}>
        <div className="card">
          <h2 style={{ marginBottom: 12 }}>Cargar un texto</h2>
          <CaptureForm clients={options.clients} />
        </div>
        <div className="stack">
          {inbox.waiting.length > 0 && (
            <div className="card">
              <LiveRefresh />
              <h3>La IA está leyendo {inbox.waiting.length === 1 ? "1 texto" : `${inbox.waiting.length} textos`}…</h3>
              {stuck && <p className="notice" style={{ marginTop: 8 }}>La IA está tardando más de lo normal. Lo reintenta sola; si sigue así, revisá que el worker esté andando y tenga la clave de la IA.</p>}
              <ul>
                {inbox.waiting.map((capture) => (
                  <li key={capture.id}>
                    {capture.subject || "Sin título"} <span className="faint">· {formatDateTime(capture.createdAt)}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {inbox.failed.map((capture) => (
            <div key={capture.id} className="card stack">
              <div>
                <span className="pill coral">No se pudo procesar</span> <b>{capture.subject || "Sin título"}</b>
              </div>
              <p className="faint">{capture.error}</p>
              <div className="row">
                <OpButton op="retryCapture" input={{ captureId: capture.id }} label="Reintentar" kind="solid" />
                <OpButton op="discardCapture" input={{ captureId: capture.id }} label="Descartar" kind="danger" />
              </div>
            </div>
          ))}
          <p className="faint">
            Uso de la IA este mes: {usage.captures} {usage.captures === 1 ? "texto" : "textos"}, USD {usage.costUsd.toFixed(2)} aprox.
          </p>
        </div>
      </div>

      <section>
        <h2>Para revisar</h2>
        {inbox.groups.length === 0 ? (
          <div className="empty">No hay propuestas pendientes.</div>
        ) : (
          <div className="stack">
            {inbox.groups.map((group) => (
              <div key={group.capture.id} className="stack">
                <div className="row between">
                  <div>
                    <b>{group.capture.subject || "Sin título"}</b>{" "}
                    <span className="faint">
                      · {SOURCE_LABEL[group.capture.source]} · {formatDateTime(group.capture.receivedAt ?? group.capture.createdAt)}
                    </span>
                    {group.capture.mailbox && (
                      <div className="faint">
                        {group.capture.fromAddress ? `De ${group.capture.fromAddress} · ` : ""}Entró por {group.capture.mailbox}
                        {group.capture.sourceUrl && (
                          <>
                            {" · "}
                            <a href={group.capture.sourceUrl} target="_blank" rel="noreferrer">
                              Abrir el original
                            </a>
                          </>
                        )}
                      </div>
                    )}
                  </div>
                  <OpButton op="discardItems" input={{ itemIds: group.items.map((item) => item.id) }} label="Descartar todo" confirm="¿Descartar todas?" kind="danger" />
                </div>
                <div className="grid2">
                  {group.items.map((item) => (
                    <ProposalCard key={item.id} item={item} pickers={options} />
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </>
  );
}

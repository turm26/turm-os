import type { Metadata } from "next";
import Link from "next/link";
import { OpButton } from "@/components/kit";
import { getDb } from "@/db/client";
import { formatDateTime } from "@/domain/text";
import { googleReady } from "@/server/google";
import { SYNC_MINUTES, currentWatchlist, mailboxList } from "@/server/mail";
import { requireUser } from "@/server/session";

export const metadata: Metadata = { title: "Correo · Turm OS" };

const OUTCOMES: Record<string, { text: string; bad?: boolean }> = {
  conectada: { text: "Casilla conectada. En unos minutos empieza a revisar los mails que lleguen desde ahora." },
  cancelado: { text: "No se conectó nada: cancelaste el permiso en Google.", bad: true },
  "sin-permiso": { text: "Google no dio permiso para leer el correo. Probá de nuevo y dejá marcada la casilla «Ver tus mensajes y tu configuración de correo electrónico».", bad: true },
  vencido: { text: "El pedido venció o se abrió en otro navegador. Probá de nuevo.", bad: true },
  "sin-configurar": { text: "Falta configurar la conexión con Google en el servidor.", bad: true },
  error: { text: "No se pudo conectar la casilla. Probá de nuevo en unos minutos.", bad: true },
};

export default async function MailPage({ searchParams }: { searchParams: Promise<{ resultado?: string }> }) {
  await requireUser({ ownerOnly: true });
  const db = getDb();
  const [{ resultado }, mailboxes, watchlist] = await Promise.all([searchParams, mailboxList(db), currentWatchlist(db)]);
  const outcome = resultado && Object.hasOwn(OUTCOMES, resultado) ? OUTCOMES[resultado] : null;
  const ready = googleReady();
  return (
    <>
      <div className="head">
        <div>
          <h1>Correo</h1>
          <p>
            Cada {SYNC_MINUTES} minutos se buscan mails de tus clientes y notas de reuniones de Meet. La IA propone tareas y decisiones, y las aprobás en <Link href="/captura">Para revisar</Link>.
          </p>
        </div>
        {ready && (
          <a className="button" href="/api/correo/conectar">
            {mailboxes.length ? "Conectar otra casilla" : "Conectar una casilla"}
          </a>
        )}
      </div>
      {outcome && (
        <p className={outcome.bad ? "notice" : "card"} role="status">
          {outcome.text}
        </p>
      )}
      {!ready && <p className="notice">La conexión con Google todavía no está configurada en el servidor.</p>}

      <section>
        <h2>Casillas conectadas</h2>
        {mailboxes.length === 0 ? (
          <div className="empty">Todavía no hay ninguna. Podés conectar todas las que uses, de a una.</div>
        ) : (
          <div className="grid2">
            {mailboxes.map((mailbox) => (
              <div key={mailbox.id} className="card stack">
                <div className="row between">
                  <b style={{ overflowWrap: "anywhere" }}>{mailbox.email}</b>
                  {mailbox.needsReconnect ? <span className="pill coral">Hay que reconectarla</span> : mailbox.lastError ? <span className="pill amber">Reintentando</span> : <span className="pill">Conectada</span>}
                </div>
                <div className="muted">
                  {mailbox.lastSyncAt ? `Última revisión: ${formatDateTime(mailbox.lastSyncAt)}` : "Todavía no se revisó"}
                  <br />
                  {mailbox.lastWeek === 1 ? "1 mail o nota capturado" : `${mailbox.lastWeek} mails y notas capturados`} en 7 días
                </div>
                {mailbox.lastError && <p className="error" style={{ margin: 0 }}>{mailbox.lastError}</p>}
                <div className="row">
                  {mailbox.needsReconnect ? (
                    <a className="button" href={`/api/correo/conectar?cuenta=${encodeURIComponent(mailbox.email)}`}>
                      Reconectar
                    </a>
                  ) : (
                    <OpButton op="syncMailboxNow" input={{ accountId: mailbox.id }} label="Revisar ahora" done="Listo: se revisa en menos de un minuto" />
                  )}
                  <OpButton op="disconnectMailbox" input={{ accountId: mailbox.id }} label="Desconectar" confirm="¿Desconectar?" kind="danger" done="Casilla desconectada" />
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <section>
        <h2>Qué se lee</h2>
        <div className="card stack">
          <ul className="guide">
            <li>Solo mails de o para los dominios ({watchlist.domains.size}) y los mails de contacto ({watchlist.addresses.size}) cargados en las fichas de clientes activos, y los avisos con notas de Gemini.</li>
            <li>Solo lo que llegue después de conectar la casilla.</li>
            <li>El permiso es de solo lectura: Turm OS no puede enviar, borrar ni marcar mails.</li>
            <li>Si un mail está en varias casillas, entra una sola vez.</li>
          </ul>
          {watchlist.unreachable.length > 0 && (
            <p className="notice" style={{ margin: 0 }}>
              <b>Sin dominio ni mail de contacto para reconocerlos:</b> {watchlist.unreachable.join(", ")}. Se carga en la ficha de cada <Link href="/clientes">cliente</Link>.
            </p>
          )}
          {watchlist.ignored.length > 0 && (
            <p className="faint" style={{ margin: 0 }}>
              Dominios que no se usan: {watchlist.ignored.map((row) => `${row.domain} de ${row.clientName} (${row.reason})`).join(", ")}.
            </p>
          )}
        </div>
      </section>
    </>
  );
}

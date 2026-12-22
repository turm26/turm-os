import Link from "next/link";
import { getDb } from "@/db/client";
import { formatDate, formatDateTime } from "@/domain/text";
import { offsiteStatus } from "@/server/backup-check";
import { mailboxList } from "@/server/mail";
import { dashboard } from "@/server/queries";
import { requireUser } from "@/server/session";

export default async function Home() {
  const user = await requireUser();
  const [stats, mailboxes, offsite] = await Promise.all([dashboard(getDb(), user), user.role === "owner" ? mailboxList(getDb()) : [], user.role === "owner" ? offsiteStatus() : null]);
  const broken = mailboxes.filter((mailbox) => mailbox.needsReconnect);
  return (
    <>
      <div className="head">
        <div>
          <h1>Inicio</h1>
          <p>Lo que está esperando tu revisión y lo que falta pasar al Tablero.</p>
        </div>
        <Link className="button" href="/captura">
          Cargar notas o un mail
        </Link>
      </div>
      {broken.length > 0 && (
        <p className="notice">
          Dejó de entrar correo de {broken.map((mailbox) => mailbox.email).join(" y ")}. <Link href="/correo">Volvé a conectarla</Link> y sigue desde donde quedó.
        </p>
      )}
      {offsite?.state === "never" && <p className="notice">Todavía no salió ninguna copia de seguridad a Google Drive: las que hay están solo en este servidor.</p>}
      {offsite?.state === "stale" && <p className="notice">La copia de seguridad en Google Drive está atrasada: la última salió el {formatDateTime(offsite.lastAt!)}. Hay que revisar el servidor.</p>}
      <div className="stats">
        <Link className={`stat${stats.proposed ? " hot" : ""}`} href="/captura">
          <b>{stats.proposed}</b>Propuestas para revisar
        </Link>
        <Link className="stat" href="/tablero">
          <b>{stats.toLoad}</b>Tareas para pasar al Tablero
        </Link>
        <Link className="stat" href="/clientes">
          <b>{stats.clients}</b>Clientes activos
        </Link>
        {stats.processing + stats.failed > 0 && (
          <Link className={`stat${stats.failed ? " warn" : ""}`} href="/captura">
            <b>{stats.processing + stats.failed}</b>
            {stats.failed ? `${stats.failed} no se pudieron procesar` : "La IA está leyendo"}
          </Link>
        )}
      </div>
      <section>
        <h2>Últimas decisiones de clientes</h2>
        {stats.recentDecisions.length === 0 ? (
          <div className="empty">Todavía no hay decisiones registradas. Aparecen cuando aprobás una en Captura o la cargás en la ficha del cliente.</div>
        ) : (
          <div className="scroll">
            <table>
              <thead>
                <tr>
                  <th>Fecha</th>
                  <th>Cliente</th>
                  <th>Decisión</th>
                </tr>
              </thead>
              <tbody>
                {stats.recentDecisions.map((decision) => (
                  <tr key={decision.id}>
                    <td>{formatDate(decision.decidedOn)}</td>
                    <td>
                      <Link href={`/clientes/${decision.clientId}`}>{decision.clientName}</Link>
                    </td>
                    <td>{decision.title}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}

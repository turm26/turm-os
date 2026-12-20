import Link from "next/link";
import { getDb } from "@/db/client";
import { formatDate } from "@/domain/text";
import { dashboard } from "@/server/queries";

export default async function Home() {
  const stats = await dashboard(getDb());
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

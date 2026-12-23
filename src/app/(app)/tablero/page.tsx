import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { TaskToLoad } from "@/components/capture";
import { LiveRefresh, OpButton } from "@/components/kit";
import { getDb } from "@/db/client";
import { taskForTablero } from "@/domain/capture";
import { formatDate, formatDateTime } from "@/domain/text";
import { tasksForTablero } from "@/server/queries";
import { requireUser } from "@/server/session";
import { checkTableroLinks } from "@/server/tablero";
import { tableroReady } from "@/server/tablero-api";

export const metadata: Metadata = { title: "Para el Tablero · Turm OS" };

export default async function ForTableroPage() {
  const user = await requireUser();
  const connected = tableroReady();
  const { pending, loaded } = await tasksForTablero(getDb());
  const byPerson = new Map<string, typeof pending>();
  for (const task of pending) {
    const key = task.assigneeName ?? "Sin responsable";
    byPerson.set(key, [...(byPerson.get(key) ?? []), task]);
  }
  return (
    <>
      <div className="head">
        <div>
          <h1>Para el Tablero</h1>
          <p>
            {connected
              ? "Las tareas que aprobás en «Para revisar» se crean solas en el proyecto del cliente. Acá quedan solo las que están en camino o necesitan que corrijas algo."
              : "Tareas aprobadas, agrupadas por responsable. Por ahora se pasan a mano: copiás la tarea, la cargás en el proyecto del Tablero y la marcás como cargada."}
          </p>
        </div>
      </div>
      {connected && pending.some((task) => task.tableroState === "queued") && <LiveRefresh />}
      {connected && user.role === "owner" && (
        <Suspense fallback={<p className="faint">Revisando la conexión con el Tablero…</p>}>
          <ConnectionCheck />
        </Suspense>
      )}
      {pending.length === 0 ? (
        <div className="empty">No hay tareas pendientes de pasar al Tablero.</div>
      ) : (
        [...byPerson.entries()].map(([person, tasks]) => (
          <section key={person}>
            <h2>
              {person} <span className="faint">· {tasks.length}</span>
            </h2>
            <div className="stack">
              {tasks.map((task) => (
                <div key={task.id} className="card row between">
                  <div style={{ flex: "1 1 320px" }}>
                    <b>{task.title}</b>
                    <div className="faint">
                      {task.clientName && <Link href={`/clientes/${task.clientId}`}>{task.clientName}</Link>} · {task.brandName}{" "}
                      {task.tableroKey ? <span className="pill">{task.tableroKey}</span> : <span className="pill coral">Marca sin proyecto del Tablero</span>}
                      {task.dueDate && <> · vence {formatDate(task.dueDate)}</>}
                    </div>
                    {task.detail && <p className="muted" style={{ margin: "6px 0 0" }}>{task.detail}</p>}
                    {connected && task.tableroState === "queued" && <p className="faint" style={{ margin: "6px 0 0" }}>{task.tableroError ? `${task.tableroError}. Se reintenta solo.` : "Enviando al Tablero…"}</p>}
                    {connected && task.tableroState === "failed" && <p className="notice" style={{ marginTop: 8 }}>{task.tableroError}. Corregilo y tocá «Reintentar».</p>}
                  </div>
                  <TaskToLoad task={task} text={taskForTablero(task)} connected={connected} />
                </div>
              ))}
            </div>
          </section>
        ))
      )}
      {loaded.length > 0 && (
        <section>
          <h2>Últimas pasadas al Tablero</h2>
          <div className="scroll">
            <table>
              <thead>
                <tr>
                  <th>Tarea</th>
                  <th>Marca</th>
                  <th>Responsable</th>
                  <th>Cargada</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {loaded.map((task) => (
                  <tr key={task.id}>
                    <td>{task.title}</td>
                    <td>{task.brandName}</td>
                    <td>{task.assigneeName}</td>
                    <td>{task.loadedAt ? formatDateTime(task.loadedAt) : ""}</td>
                    <td>
                      {task.tableroUrl ? (
                        <a href={task.tableroUrl} target="_blank" rel="noreferrer">
                          Abrir {task.tableroTask}
                        </a>
                      ) : (
                        <OpButton op="setLoaded" input={{ itemIds: [task.id], loaded: false }} label="Deshacer" />
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </>
  );
}

/** Para el propietario: si el Tablero responde y qué marcas o personas no coinciden con él. */
async function ConnectionCheck() {
  const check = await checkTableroLinks(getDb());
  if (!check.ok) return <p className="notice">No se pudo revisar la conexión: {check.message}. Las tareas aprobadas esperan y se reintentan solas.</p>;
  if (check.problems.length === 0) return <p className="faint">Conectado con el Tablero. Todas las marcas y personas activas están vinculadas.</p>;
  return (
    <details className="card" style={{ marginBottom: 16 }}>
      <summary>
        <b>Conectado con el Tablero.</b> {check.problems.length === 1 ? "Falta vincular 1 cosa" : `Falta vincular ${check.problems.length} cosas`}
      </summary>
      <ul>
        {check.problems.map((problem) => (
          <li key={problem.text}>
            <Link href={problem.href}>{problem.text}</Link>
          </li>
        ))}
      </ul>
    </details>
  );
}

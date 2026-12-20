import type { Metadata } from "next";
import Link from "next/link";
import { TaskToLoad } from "@/components/capture";
import { OpButton } from "@/components/kit";
import { getDb } from "@/db/client";
import { taskForTablero } from "@/domain/capture";
import { formatDate, formatDateTime } from "@/domain/text";
import { tasksForTablero } from "@/server/queries";

export const metadata: Metadata = { title: "Para el Tablero · Turm OS" };

export default async function ForTableroPage() {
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
          <p>Tareas aprobadas, agrupadas por responsable. Por ahora se pasan a mano: copiás la tarea, la cargás en el proyecto del Tablero y la marcás como cargada. Más adelante esto va a ser automático.</p>
        </div>
      </div>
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
                  </div>
                  <TaskToLoad task={task} text={taskForTablero(task)} />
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
                      <OpButton op="setLoaded" input={{ itemIds: [task.id], loaded: false }} label="Deshacer" />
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

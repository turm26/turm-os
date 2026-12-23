import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { BrandEditor, ClientFields, DeleteClientButton } from "@/components/forms";
import { OpButton, OpForm } from "@/components/kit";
import { getDb } from "@/db/client";
import { formatDate, formatDateTime, todayInZone } from "@/domain/text";
import { clientDetail, noteList, pickers } from "@/server/queries";
import { requireUser } from "@/server/session";

export const metadata: Metadata = { title: "Ficha de cliente · Turm OS" };

export default async function ClientPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  const db = getDb();
  const [user, detail, options, notes] = await Promise.all([requireUser(), clientDetail(db, id), pickers(db), noteList(db, id)]);
  if (!detail) notFound();
  const { client, brands, decisions, tasks, history } = detail;
  return (
    <>
      <div className="head">
        <div>
          <p style={{ margin: 0 }}>
            <Link href="/clientes">Clientes</Link>
          </p>
          <h1>
            {client.name} {client.internal && <span className="pill amber">Interno</span>} {!client.active && <span className="pill gray">Inactivo</span>}
          </h1>
          {client.domains && <p>Dominios: {client.domains.split("\n").join(", ")}</p>}
        </div>
      </div>

      <div className="grid2" style={{ alignItems: "start" }}>
        <section style={{ marginTop: 0 }}>
          <h2>Decisiones acordadas</h2>
          <div className="card" style={{ marginBottom: 12 }}>
            <OpForm op="createDecision" extra={{ clientId: client.id }} submit="Registrar decisión" done="Decisión registrada">
              <div className="fields">
                <label>
                  Qué se decidió
                  <input name="title" required maxLength={300} />
                </label>
                <label>
                  Fecha
                  <input name="decidedOn" type="date" defaultValue={todayInZone()} required />
                </label>
                <label>
                  Marca
                  <select name="brandId" defaultValue="">
                    <option value="">Todas</option>
                    {brands.map((brand) => (
                      <option key={brand.id} value={brand.id}>
                        {brand.name}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <label>
                Detalle
                <textarea name="detail" style={{ minHeight: 60 }} />
              </label>
            </OpForm>
          </div>
          {decisions.length === 0 ? (
            <div className="empty">Sin decisiones registradas.</div>
          ) : (
            <div className="stack">
              {decisions.map((decision) => (
                <div key={decision.id} className="card">
                  <div className="row between">
                    <span className="faint">
                      {formatDate(decision.decidedOn)}
                      {decision.brandName && ` · ${decision.brandName}`}
                      {decision.fromCapture && " · de un mail o una reunión"}
                    </span>
                    <OpButton op="deleteDecision" input={{ decisionId: decision.id }} label="Borrar" confirm="¿Borrar?" kind="danger" />
                  </div>
                  <b>{decision.title}</b>
                  {decision.detail && <p className="muted" style={{ margin: "4px 0 0" }}>{decision.detail}</p>}
                </div>
              ))}
            </div>
          )}
        </section>

        <section style={{ marginTop: 0 }}>
          <h2>Marcas</h2>
          <div className="stack">
            {brands.length === 0 && <div className="empty">Este cliente no tiene marcas. Sumá al menos una para poder mandarle tareas al Tablero.</div>}
            {brands.map((brand) => (
              <BrandEditor key={brand.id} brand={brand} team={options.team} otherClients={options.clients.filter((other) => other.id !== client.id)} services={options.services} />
            ))}
            <div className="card">
              <h3 style={{ marginBottom: 10 }}>Sumar una marca</h3>
              <OpForm op="createBrand" extra={{ clientId: client.id }} submit="Sumar marca" done="Marca sumada">
                <div className="fields">
                  <label>
                    Nombre
                    <input name="name" required maxLength={120} />
                  </label>
                  <label>
                    Clave del proyecto en el Tablero
                    <input name="tableroKey" maxLength={20} placeholder="ACME" />
                  </label>
                </div>
              </OpForm>
            </div>
          </div>
        </section>
      </div>

      <section>
        <div className="row between" style={{ marginBottom: 12 }}>
          <h2>Reuniones</h2>
          <Link className="button ghost" href={`/reuniones?cliente=${client.id}`}>
            Nueva reunión
          </Link>
        </div>
        {notes.length === 0 ? (
          <div className="empty">Sin notas de reuniones.</div>
        ) : (
          <ul className="stack" style={{ listStyle: "none", padding: 0, gap: 6 }}>
            {notes.map((note) => (
              <li key={note.id}>
                <span className="faint">{formatDate(note.meetingDate)}</span> <Link href={`/reuniones/${note.id}`}>{note.title}</Link>
                {note.brandName && <span className="faint"> · {note.brandName}</span>} {!note.processedAt && <span className="pill amber">Sin procesar</span>}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section>
        <h2>Tareas aprobadas</h2>
        {tasks.length === 0 ? (
          <div className="empty">Ninguna todavía.</div>
        ) : (
          <div className="scroll">
            <table>
              <thead>
                <tr>
                  <th>Tarea</th>
                  <th>Marca</th>
                  <th>Responsable</th>
                  <th>Vence</th>
                  <th>Estado</th>
                </tr>
              </thead>
              <tbody>
                {tasks.map((task) => (
                  <tr key={task.id}>
                    <td>{task.title}</td>
                    <td>{task.brandName}</td>
                    <td>{task.assigneeName}</td>
                    <td>{formatDate(task.dueDate)}</td>
                    <td>
                      {task.loadedAt ? (
                        <span className="pill">{task.tableroUrl ? <a href={task.tableroUrl} target="_blank" rel="noreferrer">{task.tableroTask}</a> : "En el Tablero"}</span>
                      ) : (
                        <span className="pill amber">{task.tableroState === "queued" ? "Enviando" : "Falta pasarla"}</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section>
        <h2>Datos del cliente</h2>
        <div className="card">
          <OpForm op="updateClient" extra={{ clientId: client.id }} submit="Guardar ficha" done="Ficha guardada" reset={false}>
            <ClientFields client={client} />
          </OpForm>
          {user.role === "owner" && (
            <div className="row" style={{ marginTop: 12 }}>
              <DeleteClientButton client={client} brands={brands.map((brand) => brand.name)} />
            </div>
          )}
        </div>
      </section>

      <section>
        <h2>Historial</h2>
        {history.length === 0 ? (
          <div className="empty">Sin movimientos.</div>
        ) : (
          <ul className="stack" style={{ listStyle: "none", padding: 0, gap: 6 }}>
            {history.map((entry) => (
              <li key={entry.id}>
                <span className="faint">{formatDateTime(entry.createdAt)}</span> {entry.summary}
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}

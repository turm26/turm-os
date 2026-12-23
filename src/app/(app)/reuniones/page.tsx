import type { Metadata } from "next";
import Link from "next/link";
import { NewNoteForm } from "@/components/notes";
import { getDb } from "@/db/client";
import { formatDate, todayInZone } from "@/domain/text";
import { noteList, pickers } from "@/server/queries";

export const metadata: Metadata = { title: "Reuniones · Turm OS" };

export default async function NotesPage({ searchParams }: { searchParams: Promise<{ cliente?: string | string[] }> }) {
  const { cliente } = await searchParams;
  const db = getDb();
  const [notes, options] = await Promise.all([noteList(db), pickers(db)]);
  const preset = typeof cliente === "string" && options.clients.some((client) => client.id === cliente) ? cliente : "";
  return (
    <>
      <div className="head">
        <div>
          <h1>Reuniones</h1>
          <p>Un anotador para reuniones presenciales. Escribís mientras se habla y, al terminar, la IA saca las tareas y lo acordado, y te lo deja en «Para revisar». La nota queda guardada en la ficha del cliente.</p>
        </div>
      </div>
      <div className="card">
        <h2 style={{ marginBottom: 12 }}>Nueva reunión</h2>
        <NewNoteForm clients={options.clients} brands={options.brands} defaultClientId={preset} today={todayInZone()} />
      </div>
      <section>
        <h2>Notas</h2>
        {notes.length === 0 ? (
          <div className="empty">Todavía no hay notas de reuniones.</div>
        ) : (
          <div className="scroll">
            <table>
              <thead>
                <tr>
                  <th>Fecha</th>
                  <th>Reunión</th>
                  <th>Cliente</th>
                  <th>Estado</th>
                </tr>
              </thead>
              <tbody>
                {notes.map((note) => (
                  <tr key={note.id}>
                    <td>{formatDate(note.meetingDate)}</td>
                    <td>
                      <Link href={`/reuniones/${note.id}`}>
                        <b>{note.title}</b>
                      </Link>
                    </td>
                    <td>
                      {note.clientName}
                      {note.brandName && <span className="faint"> · {note.brandName}</span>}
                    </td>
                    <td>{note.processedAt ? <span className="pill">Procesada</span> : <span className="pill amber">Sin procesar</span>}</td>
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

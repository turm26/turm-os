import type { Metadata } from "next";
import { TeamRow } from "@/components/forms";
import { OpForm } from "@/components/kit";
import { getDb } from "@/db/client";
import { teamList } from "@/server/queries";

export const metadata: Metadata = { title: "Equipo · Turm OS" };

export default async function TeamPage() {
  const people = await teamList(getDb());
  return (
    <>
      <div className="head">
        <div>
          <h1>Equipo</h1>
          <p>Las personas de Turm que pueden quedar a cargo de una tarea. No necesitan entrar a Turm OS: reciben las tareas en el Tablero.</p>
        </div>
      </div>
      {people.length === 0 ? (
        <div className="empty">Todavía no cargaste al equipo.</div>
      ) : (
        <div className="scroll">
          <table>
            <thead>
              <tr>
                <th>Nombre</th>
                <th>Correo del Tablero</th>
                <th>Servicios a cargo</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {people.map((person) => (
                <TeamRow key={person.id} person={person} />
              ))}
            </tbody>
          </table>
        </div>
      )}
      <section>
        <h2>Sumar a alguien</h2>
        <div className="card">
          <OpForm op="createTeamMember" submit="Sumar" done="Persona sumada">
            <div className="fields">
              <label>
                Nombre
                <input name="name" required maxLength={120} />
              </label>
              <label>
                Correo con el que entra al Tablero (opcional)
                <input name="email" type="email" />
              </label>
            </div>
          </OpForm>
        </div>
      </section>
    </>
  );
}

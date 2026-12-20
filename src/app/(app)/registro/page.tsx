import type { Metadata } from "next";
import { getDb } from "@/db/client";
import { formatDateTime } from "@/domain/text";
import { activityLog } from "@/server/queries";
import { requireUser } from "@/server/session";

export const metadata: Metadata = { title: "Registro de cambios · Turm OS" };

export default async function LogPage() {
  await requireUser({ ownerOnly: true });
  const entries = await activityLog(getDb());
  return (
    <>
      <div className="head">
        <div>
          <h1>Registro de cambios</h1>
          <p>Los últimos 200 movimientos: quién hizo qué y cuándo. No se puede editar.</p>
        </div>
      </div>
      <div className="scroll">
        <table>
          <thead>
            <tr>
              <th>Cuándo</th>
              <th>Quién</th>
              <th>Qué</th>
            </tr>
          </thead>
          <tbody>
            {entries.map((entry) => (
              <tr key={entry.id}>
                <td style={{ whiteSpace: "nowrap" }}>{formatDateTime(entry.createdAt)}</td>
                <td>{entry.actorName}</td>
                <td>{entry.summary}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

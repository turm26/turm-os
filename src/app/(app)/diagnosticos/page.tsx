import type { Metadata } from "next";
import Link from "next/link";
import { NewDiagnosticForm } from "@/components/diagnostic";
import { getDb } from "@/db/client";
import { formatDateTime } from "@/domain/text";
import { diagnosticList } from "@/server/diagnostic-queries";
import { pickers } from "@/server/queries";

export const metadata: Metadata = { title: "Diagnósticos · Turm OS" };

export default async function DiagnosticsPage() {
  const db = getDb();
  const [rows, options] = await Promise.all([diagnosticList(db), pickers(db)]);
  return (
    <>
      <div className="head">
        <div>
          <h1>Diagnósticos de IA</h1>
          <p>
            El mismo método para Turm y para otras empresas: encuesta al equipo, entrevistas que la IA convierte en hallazgos, mapa de procesos y un ranking de casos por impacto en cinco valores
            (tiempo, calidad, velocidad, crecimiento y riesgo de persona clave).
          </p>
        </div>
      </div>
      <div className="card">
        <h2 style={{ marginBottom: 12 }}>Nuevo diagnóstico</h2>
        <NewDiagnosticForm clients={options.clients} />
      </div>
      <section>
        <h2>Diagnósticos</h2>
        {rows.length === 0 ? (
          <div className="empty">Todavía no hay diagnósticos. El primero puede ser el de Turm.</div>
        ) : (
          <div className="scroll">
            <table>
              <thead>
                <tr>
                  <th>Empresa</th>
                  <th>Encuesta</th>
                  <th>Personas con tareas</th>
                  <th>Entrevistas</th>
                  <th>Casos</th>
                  <th>Creado</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id}>
                    <td>
                      <Link href={`/diagnosticos/${row.id}`}>{row.name}</Link>
                      {row.clientName && <div className="faint">{row.clientName}</div>}
                      {row.closedAt && <span className="pill gray">Cerrado</span>}
                    </td>
                    <td>{!row.surveyEnabled ? <span className="faint">Sin encuesta</span> : row.surveyOpen ? <span className="pill">Abierta</span> : <span className="pill gray">Cerrada</span>}</td>
                    <td>{row.responses}</td>
                    <td>{row.interviews}</td>
                    <td>{row.cases}</td>
                    <td className="faint">{formatDateTime(row.createdAt)}</td>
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

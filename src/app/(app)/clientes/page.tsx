import type { Metadata } from "next";
import Link from "next/link";
import { NewClientForm } from "@/components/forms";
import { getDb } from "@/db/client";
import { formatDate } from "@/domain/text";
import { clientList } from "@/server/queries";

export const metadata: Metadata = { title: "Clientes · Turm OS" };

export default async function ClientsPage() {
  const clients = await clientList(getDb());
  return (
    <>
      <div className="head">
        <div>
          <h1>Clientes</h1>
          <p>Un cliente es la empresa que paga. Sus marcas son lo que trabaja el equipo, y cada una se vincula con su proyecto del Tablero.</p>
        </div>
      </div>
      {clients.length === 0 ? (
        <div className="empty">Todavía no hay clientes. Creá el primero abajo.</div>
      ) : (
        <div className="scroll">
          <table>
            <thead>
              <tr>
                <th>Cliente</th>
                <th>Marcas (proyecto del Tablero)</th>
                <th>Última decisión</th>
                <th>Para el Tablero</th>
              </tr>
            </thead>
            <tbody>
              {clients.map((client) => (
                <tr key={client.id}>
                  <td>
                    <Link href={`/clientes/${client.id}`}>
                      <b>{client.name}</b>
                    </Link>{" "}
                    {!client.active && <span className="pill gray">Inactivo</span>}
                  </td>
                  <td>
                    {client.brands.length === 0 ? (
                      <span className="pill coral">Sin marcas</span>
                    ) : (
                      client.brands.map((brand) => (
                        <div key={brand.name}>
                          {brand.name} {brand.tableroKey ? <span className="pill">{brand.tableroKey}</span> : <span className="pill coral">sin Tablero</span>}
                        </div>
                      ))
                    )}
                  </td>
                  <td>{client.lastDecision ? formatDate(client.lastDecision) : <span className="faint">Ninguna</span>}</td>
                  <td>{client.toLoad || ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <section>
        <h2>Nuevo cliente</h2>
        <div className="card">
          <NewClientForm />
        </div>
      </section>
    </>
  );
}

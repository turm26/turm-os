import type { Metadata } from "next";
import { OpForm } from "@/components/kit";
import { getDb } from "@/db/client";
import { serviceList } from "@/server/queries";
import { requireUser } from "@/server/session";

export const metadata: Metadata = { title: "Servicios · Turm OS" };

export default async function ServicesPage() {
  await requireUser({ ownerOnly: true });
  const services = await serviceList(getDb());
  return (
    <>
      <div className="head">
        <div>
          <h1>Servicios</h1>
          <p>Los servicios que Turm ofrece. Aparecen en cada marca para asignar responsables y la IA de la Captura los usa para clasificar las tareas. Un servicio desactivado no se borra: conserva sus responsables y sus tareas, pero no se puede elegir de nuevo.</p>
        </div>
      </div>
      <div className="stack">
        {services.map((service) => (
          <div key={service.key} className="card">
            <OpForm op="updateService" extra={{ key: service.key }} submit="Guardar" done="Servicio guardado" reset={false}>
              <div className="fields">
                <label>
                  Nombre
                  <input name="name" defaultValue={service.name} required maxLength={60} />
                </label>
                <label className="check">
                  <input type="checkbox" name="active" defaultChecked={service.active} /> Activo
                </label>
              </div>
            </OpForm>
          </div>
        ))}
      </div>
      <section>
        <h2>Sumar un servicio</h2>
        <div className="card">
          <OpForm op="createService" submit="Crear servicio" done="Servicio creado">
            <label>
              Nombre
              <input name="name" required maxLength={60} placeholder="Por ejemplo: Mercado Libre Ads" />
            </label>
          </OpForm>
        </div>
      </section>
    </>
  );
}

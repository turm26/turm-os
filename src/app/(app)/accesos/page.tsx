import type { Metadata } from "next";
import { NewUserForm, ResetPasswordButton } from "@/components/forms";
import { OpButton } from "@/components/kit";
import { getDb } from "@/db/client";
import { userList } from "@/server/queries";
import { requireUser } from "@/server/session";

export const metadata: Metadata = { title: "Accesos · Turm OS" };

export default async function AccessPage() {
  const me = await requireUser({ ownerOnly: true });
  const users = await userList(getDb());
  return (
    <>
      <div className="head">
        <div>
          <h1>Accesos</h1>
          <p>Quién puede entrar a Turm OS. Es independiente del Tablero: tener cuenta en uno no da acceso al otro.</p>
        </div>
      </div>
      <div className="scroll">
        <table>
          <thead>
            <tr>
              <th>Persona</th>
              <th>Rol</th>
              <th>Estado</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {users.map((user) => (
              <tr key={user.id}>
                <td>
                  <b>{user.name}</b>
                  <div className="faint">{user.email}</div>
                </td>
                <td>{user.role === "owner" ? "Propietario" : "Usuario"}</td>
                <td>
                  {user.deactivatedAt ? (
                    <span className="pill gray">Sin acceso</span>
                  ) : user.mustChangePassword ? (
                    <span className="pill amber">Contraseña temporal</span>
                  ) : (
                    <span className="pill">Activo</span>
                  )}
                </td>
                <td>
                  {user.id !== me.id && (
                    <div className="row">
                      {!user.deactivatedAt && <ResetPasswordButton userId={user.id} />}
                      <OpButton
                        op="setUserActive"
                        input={{ userId: user.id, active: Boolean(user.deactivatedAt) }}
                        label={user.deactivatedAt ? "Devolver acceso" : "Quitar acceso"}
                        confirm={user.deactivatedAt ? undefined : "¿Quitar acceso?"}
                        kind={user.deactivatedAt ? "ghost" : "danger"}
                      />
                    </div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <section>
        <h2>Dar acceso a alguien</h2>
        <div className="card">
          <NewUserForm />
        </div>
      </section>
    </>
  );
}

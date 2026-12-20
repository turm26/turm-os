"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { SERVICES, SERVICE_LABEL } from "@/domain/text";
import { changePasswordAction, logInAction, logOutAction } from "@/server/actions";
import { OpButton, OpForm, SaveSelect, useOp } from "./kit";

const OFFLINE = { ok: false as const, message: "No hay conexión con el servidor. Probá de nuevo." };

// --- Cuenta ---

export function LoginForm({ next }: { next: string }) {
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  const router = useRouter();
  return (
    <form
      className="stack"
      onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        start(async () => {
          const result = await logInAction(String(data.get("email") ?? ""), String(data.get("password") ?? "")).catch(() => OFFLINE);
          if (!result.ok) return setError(result.message);
          router.replace(result.mustChangePassword ? "/cuenta" : next);
          router.refresh();
        });
      }}
    >
      <label>
        Correo
        <input id="email" name="email" type="email" autoComplete="username" required />
      </label>
      <label>
        Contraseña
        <input id="password" name="password" type="password" autoComplete="current-password" required />
      </label>
      {error && <p className="error">{error}</p>}
      <button type="submit" disabled={pending}>
        {pending ? "Entrando…" : "Entrar"}
      </button>
    </form>
  );
}

export function ChangePasswordForm() {
  const [message, setMessage] = useState<{ text: string; bad: boolean } | null>(null);
  const [pending, start] = useTransition();
  const router = useRouter();
  return (
    <form
      className="stack"
      onSubmit={(event) => {
        event.preventDefault();
        const form = event.currentTarget;
        const data = new FormData(form);
        if (data.get("next") !== data.get("repeat")) return setMessage({ text: "Las contraseñas nuevas no coinciden", bad: true });
        start(async () => {
          const result = await changePasswordAction(String(data.get("current") ?? ""), String(data.get("next") ?? "")).catch(() => OFFLINE);
          if (!result.ok) return setMessage({ text: result.message, bad: true });
          form.reset();
          setMessage({ text: "Listo, tu contraseña cambió.", bad: false });
          router.refresh();
        });
      }}
    >
      <label>
        Contraseña actual
        <input name="current" type="password" autoComplete="current-password" required />
      </label>
      <label>
        Contraseña nueva (10 caracteres o más)
        <input name="next" type="password" autoComplete="new-password" minLength={10} required />
      </label>
      <label>
        Repetila
        <input name="repeat" type="password" autoComplete="new-password" minLength={10} required />
      </label>
      {message && <p className={message.bad ? "error" : "pill"}>{message.text}</p>}
      <div className="row">
        <button type="submit" disabled={pending}>
          {pending ? "Guardando…" : "Cambiar contraseña"}
        </button>
      </div>
    </form>
  );
}

export function LogoutButton() {
  const router = useRouter();
  return (
    <button
      type="button"
      className="ghost"
      style={{ color: "inherit", borderColor: "rgba(255,255,255,.3)", width: "100%", justifyContent: "center" }}
      onClick={async () => {
        await logOutAction().catch(() => undefined);
        router.replace("/login");
        router.refresh();
      }}
    >
      Salir
    </button>
  );
}

// --- Accesos ---

export function NewUserForm() {
  const [issued, setIssued] = useState<string | null>(null);
  return (
    <div className="stack">
      <OpForm op="createUser" submit="Dar acceso" onDone={(value) => setIssued((value as { temporaryPassword: string }).temporaryPassword)}>
        <div className="fields">
          <label>
            Nombre
            <input name="name" required />
          </label>
          <label>
            Correo
            <input name="email" type="email" required />
          </label>
          <label>
            Rol
            <select name="role" defaultValue="member">
              <option value="member">Usuario</option>
              <option value="owner">Propietario (maneja accesos)</option>
            </select>
          </label>
        </div>
      </OpForm>
      {issued && <TemporaryPassword value={issued} />}
    </div>
  );
}

export function ResetPasswordButton({ userId }: { userId: string }) {
  const { pending, call } = useOp();
  const [issued, setIssued] = useState<string | null>(null);
  return (
    <div className="stack">
      <button
        type="button"
        className="ghost"
        disabled={pending}
        onClick={async () => {
          const value = (await call("resetPassword", { userId })) as { temporaryPassword: string } | undefined;
          if (value) setIssued(value.temporaryPassword);
        }}
      >
        Nueva contraseña temporal
      </button>
      {issued && <TemporaryPassword value={issued} />}
    </div>
  );
}

function TemporaryPassword({ value }: { value: string }) {
  return (
    <div className="notice">
      Contraseña temporal (se muestra una sola vez; al entrar se pide cambiarla):
      <div className="secret" style={{ marginTop: 6 }}>
        {value}
      </div>
    </div>
  );
}

// --- Clientes y marcas ---

export function ClientFields({ client }: { client?: { name: string; domains: string; contact: string; notes: string; active: boolean } }) {
  return (
    <>
      <div className="fields">
        <label>
          Nombre del cliente (la empresa que paga)
          <input name="name" defaultValue={client?.name} required maxLength={120} />
        </label>
        <label>
          Dominios de correo (uno por línea)
          <textarea name="domains" defaultValue={client?.domains} style={{ minHeight: 64 }} placeholder={"acme.com\nacme.com.ar"} />
        </label>
      </div>
      <label>
        Contacto (nombres, mails, teléfonos)
        <textarea name="contact" defaultValue={client?.contact} style={{ minHeight: 64 }} />
      </label>
      <label>
        Notas
        <textarea name="notes" defaultValue={client?.notes} style={{ minHeight: 80 }} />
      </label>
      {client && (
        <label className="check">
          <input type="checkbox" name="active" defaultChecked={client.active} /> Cliente activo
        </label>
      )}
    </>
  );
}

export function NewClientForm() {
  const router = useRouter();
  return (
    <OpForm op="createClient" submit="Crear cliente" done="Cliente creado" onDone={(value) => router.push(`/clientes/${(value as { clientId: string }).clientId}`)}>
      <ClientFields />
    </OpForm>
  );
}

type Owner = { service: string; teamId: string };

export function BrandEditor({
  brand,
  team,
  otherClients,
}: {
  brand: { id: string; name: string; tableroKey: string; notes: string; owners: Owner[] };
  team: { id: string; name: string }[];
  otherClients: { id: string; name: string }[];
}) {
  const [editing, setEditing] = useState(false);
  const ownerOf = (service: string) => brand.owners.find((owner) => owner.service === service)?.teamId ?? null;
  return (
    <div className="card stack">
      <div className="row between">
        <div>
          <h3>{brand.name}</h3>
          <span className={brand.tableroKey ? "pill" : "pill coral"}>{brand.tableroKey ? `Tablero: ${brand.tableroKey}` : "Sin proyecto del Tablero"}</span>
        </div>
        <div className="row">
          <button type="button" className="ghost" onClick={() => setEditing(!editing)}>
            {editing ? "Cerrar" : "Editar"}
          </button>
          <OpButton op="deleteBrand" input={{ brandId: brand.id }} label="Borrar" confirm="¿Borrar la marca?" kind="danger" done="Marca borrada" />
        </div>
      </div>
      {editing && (
        <OpForm op="updateBrand" extra={{ brandId: brand.id }} submit="Guardar marca" done="Marca guardada" reset={false}>
          <div className="fields">
            <label>
              Nombre
              <input name="name" defaultValue={brand.name} required />
            </label>
            <label>
              Clave del proyecto en el Tablero
              <input name="tableroKey" defaultValue={brand.tableroKey} maxLength={20} />
            </label>
          </div>
          <label>
            Notas
            <textarea name="notes" defaultValue={brand.notes} style={{ minHeight: 64 }} />
          </label>
        </OpForm>
      )}
      {editing && otherClients.length > 0 && (
        <OpForm op="moveBrand" extra={{ brandId: brand.id }} submit="Mover marca" done="Marca movida">
          <label>
            Mover a otro cliente (se lleva sus decisiones, notas y tareas)
            <select name="clientId" required defaultValue="">
              <option value="" disabled>
                Elegí el cliente
              </option>
              {otherClients.map((client) => (
                <option key={client.id} value={client.id}>
                  {client.name}
                </option>
              ))}
            </select>
          </label>
        </OpForm>
      )}
      <div>
        <p className="faint">Quién se ocupa de cada servicio. De acá sale el responsable que se sugiere para cada tarea.</p>
        <div className="fields">
          {SERVICES.filter((service) => service !== "other").map((service) => (
            <SaveSelect key={service} op="setBrandOwner" input={{ brandId: brand.id, service }} field="teamId" value={ownerOf(service)} options={team} empty="No contratado" label={SERVICE_LABEL[service]} />
          ))}
        </div>
      </div>
    </div>
  );
}

/** Borra el cliente después de una confirmación que dice qué se borra con él. */
export function DeleteClientButton({ client, brands }: { client: { id: string; name: string }; brands: string[] }) {
  const router = useRouter();
  const { pending, call } = useOp();
  return (
    <button
      type="button"
      className="danger"
      disabled={pending}
      onClick={async () => {
        const withBrands = brands.length
          ? `\n\nTambién se borran sus marcas (${brands.join(", ")}) con sus decisiones y notas. Si alguna marca es de otro cliente, movela antes.`
          : "";
        if (!window.confirm(`¿Borrar el cliente ${client.name}?${withBrands}\n\nNo se puede deshacer.`)) return;
        if ((await call("deleteClient", { clientId: client.id }, "Cliente borrado")) !== undefined) router.push("/clientes");
      }}
    >
      {pending ? "…" : "Borrar cliente"}
    </button>
  );
}

// --- Equipo ---

export function TeamRow({ person }: { person: { id: string; name: string; email: string | null; active: boolean; services: number } }) {
  const [editing, setEditing] = useState(false);
  if (!editing)
    return (
      <tr>
        <td>
          <b>{person.name}</b> {!person.active && <span className="pill gray">Inactiva</span>}
        </td>
        <td>{person.email || <span className="faint">Sin correo</span>}</td>
        <td>{person.services}</td>
        <td>
          <button type="button" className="ghost" onClick={() => setEditing(true)}>
            Editar
          </button>
        </td>
      </tr>
    );
  return (
    <tr>
      <td colSpan={4}>
        <OpForm op="updateTeamMember" extra={{ teamId: person.id }} submit="Guardar" done="Guardado" reset={false} onDone={() => setEditing(false)}>
          <div className="fields">
            <label>
              Nombre
              <input name="name" defaultValue={person.name} required />
            </label>
            <label>
              Correo del Tablero
              <input name="email" type="email" defaultValue={person.email ?? ""} />
            </label>
            <label className="check">
              <input type="checkbox" name="active" defaultChecked={person.active} /> Activa
            </label>
          </div>
        </OpForm>
      </td>
    </tr>
  );
}

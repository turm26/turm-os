"use client";

import { useRef, useState } from "react";
import type { Pickers } from "@/server/queries";
import { CopyButton, OpButton, OpForm, SaveSelect, notify, useOp } from "./kit";

export function CaptureForm({ clients }: { clients: { id: string; name: string }[] }) {
  return (
    <OpForm op="createCapture" submit="Mandar a la IA" done="Listo: la IA lo está leyendo. Lo que encuentre aparece acá abajo">
      <div className="fields">
        <label>
          Título (opcional)
          <input id="capture-subject" name="subject" maxLength={300} placeholder="Reunión con el cliente, 19/12" />
        </label>
        <label>
          Cliente (si ya lo sabés)
          <select id="capture-client" name="clientId" defaultValue="">
            <option value="">Que lo deduzca la IA</option>
            {clients.map((client) => (
              <option key={client.id} value={client.id}>
                {client.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label>
        Notas de la reunión, mail o texto
        <textarea id="capture-body" name="body" required minLength={20} style={{ minHeight: 180 }} placeholder="Pegá acá las notas de Gemini, un mail o lo que hayas anotado." />
      </label>
    </OpForm>
  );
}

/** Título de la página con el botón para pegar un texto: el formulario se abre solo cuando hace falta. */
export function ReviewHead({ summary, clients, startOpen }: { summary: string; clients: { id: string; name: string }[]; startOpen: boolean }) {
  const [open, setOpen] = useState(startOpen);
  return (
    <>
      <div className="head">
        <div>
          <h1>Para revisar</h1>
          <p role="status">{summary}</p>
        </div>
        <button type="button" className="ghost" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? "Cerrar" : "Pegar un texto"}
        </button>
      </div>
      {open && (
        <div className="card" style={{ marginBottom: 18 }}>
          <h2 style={{ marginBottom: 12 }}>Pegar un texto</h2>
          <CaptureForm clients={clients} />
        </div>
      )}
    </>
  );
}

type Item = {
  id: string;
  kind: "task" | "decision";
  title: string;
  detail: string;
  quote: string;
  clientId: string | null;
  brandId: string | null;
  service: string | null;
  assigneeId: string | null;
  dueDate: string | null;
};

/** Una propuesta, contada como una frase: quién la hace, de qué marca es y cuándo vence. */
export function ProposalItem({ item, pickers, connected, resolved }: { item: Item; pickers: Pickers; connected: boolean; resolved: { quote: string; where: string } | null }) {
  const { pending, call } = useOp();
  const [editing, setEditing] = useState(false);
  // Lo último que se guardó desde esta tarjeta: aprobar espera a que termine.
  const saving = useRef<Promise<unknown>>(Promise.resolve());
  const id = (field: string) => `${field}-${item.id}`;
  const input = { itemId: item.id };
  const task = item.kind === "task";
  const save = (change: Record<string, unknown>) => (saving.current = call("updateItem", { ...input, ...change }));

  const brands = pickers.brands.filter((brand) => brand.clientId === item.clientId);
  const services = pickers.services.filter((service) => service.active || service.key === item.service);
  const person = pickers.team.find((candidate) => candidate.id === item.assigneeId);
  const missing = !item.clientId
    ? { text: "Falta elegir el cliente", field: "client" }
    : task && !item.brandId
      ? { text: "Falta elegir la marca", field: "brand" }
      : task && !person
        ? { text: "Falta elegir quién la hace", field: "who" }
        : null;

  const approve = async () => {
    await saving.current;
    const value = (await call("approveItem", input)) as { kind: string; tablero?: string; problem?: string | null } | undefined;
    if (!value) return;
    if (value.kind === "decision") notify("Guardado en la ficha del cliente");
    else if (value.tablero === "queued") notify("Listo: en unos segundos aparece en el Tablero");
    else if (value.tablero === "failed") notify(`Tarea aprobada, pero no se pudo mandar. ${value.problem}. Está en «Para el Tablero»`, true);
    else notify("Tarea aprobada: está en «Para el Tablero»");
  };

  const heading = (
    <>
      <p className={`kind${task ? "" : " agreed"}`}>{task ? "Falta hacer" : "Ya quedó acordado"}</p>
      <h3>{item.title}</h3>
      {item.detail && <p className="muted">{item.detail}</p>}
      {item.quote && <p className="said">Lo dice así: «{item.quote}»</p>}
    </>
  );

  if (task && resolved)
    return (
      <div className="review-item">
        {heading}
        <p className="hint">
          <b>Parece que ya se resolvió.</b> {resolved.where}: «{resolved.quote}»
        </p>
        <div className="row">
          <button type="button" disabled={pending} onClick={() => call("markDone", input, "Marcada como ya hecha")}>
            Sí, ya está hecha
          </button>
          <button type="button" className="ghost" disabled={pending} onClick={() => call("keepItem", input)}>
            Todavía falta
          </button>
        </div>
      </div>
    );

  return (
    <div className="review-item">
      {heading}
      {task && (
        <div className={`assign${person ? "" : " missing"}`} role="group" aria-label="Quién la hace">
          <span>¿Quién la hace?</span>
          {pickers.team.map((candidate, index) => (
            <button key={candidate.id} id={index === 0 ? id("who") : undefined} type="button" aria-pressed={candidate.id === item.assigneeId} disabled={pending} onClick={() => save({ assigneeId: candidate.id })}>
              {candidate.name}
            </button>
          ))}
        </div>
      )}
      <div className="sentence">
        {!item.clientId ? (
          <>
            <label htmlFor={id("client")}>Es del cliente</label>
            <select id={id("client")} className="missing" value="" disabled={pending} onChange={(event) => save({ clientId: event.target.value || null })}>
              <option value="">elegí cuál</option>
              {pickers.clients.map((client) => (
                <option key={client.id} value={client.id}>
                  {client.name}
                </option>
              ))}
            </select>
          </>
        ) : (
          <>
            <label htmlFor={id("brand")}>{task ? "Es de" : "Se guarda en la ficha, para"}</label>
            <select id={id("brand")} className={task && !item.brandId ? "missing" : undefined} value={item.brandId ?? ""} disabled={pending} onChange={(event) => save({ brandId: event.target.value || null })}>
              {(!task || !item.brandId) && <option value="">{task ? "elegí la marca" : "todas las marcas"}</option>}
              {brands.map((brand) => (
                <option key={brand.id} value={brand.id}>
                  {brand.name}
                </option>
              ))}
            </select>
          </>
        )}
        {task && (
          <>
            <label htmlFor={id("due")}>y vence</label>
            <input id={id("due")} type="date" defaultValue={item.dueDate ?? ""} onBlur={(event) => event.target.value !== (item.dueDate ?? "") && void save({ dueDate: event.target.value || null })} />
          </>
        )}
      </div>
      {editing && (
        <div className="stack editing">
          <label>
            Título
            <input defaultValue={item.title} maxLength={300} onBlur={(event) => event.target.value.trim() && event.target.value.trim() !== item.title && void save({ title: event.target.value.trim() })} />
          </label>
          <label>
            Detalle
            <textarea defaultValue={item.detail} maxLength={2000} style={{ minHeight: 70 }} onBlur={(event) => event.target.value.trim() !== item.detail && void save({ detail: event.target.value.trim() })} />
          </label>
          <div className="fields">
            <SaveSelect op="updateItem" input={input} field="clientId" value={item.clientId} options={pickers.clients} empty="Elegí el cliente" label="Cliente" />
            <SaveSelect op="updateItem" input={input} field="service" value={item.service} options={services.map((service) => ({ id: service.key, name: service.name }))} empty="Sin servicio" label="Servicio" />
          </div>
        </div>
      )}
      <div className="row">
        {missing ? (
          <button type="button" className="missing" onClick={() => document.getElementById(id(missing.field))?.focus()}>
            {missing.text}
          </button>
        ) : (
          <button type="button" onClick={approve}>
            {!task ? "Guardar en la ficha" : connected ? `Crear tarea para ${person!.name}` : `Aprobar para ${person!.name}`}
          </button>
        )}
        {task && (
          <button type="button" className="ghost" disabled={pending} onClick={() => call("markDone", input, "Marcada como ya hecha")}>
            Ya está hecha
          </button>
        )}
        <button type="button" className="plain" disabled={pending} onClick={() => call("discardItems", { itemIds: [item.id] }, "Descartada")}>
          No sirve
        </button>
        <button type="button" className="plain" aria-expanded={editing} onClick={() => setEditing(!editing)}>
          {editing ? "Listo" : "Editar"}
        </button>
        <button type="button" className="switch" disabled={pending} onClick={() => save({ kind: task ? "decision" : "task" })}>
          {task ? "No es una tarea, ya quedó acordado" : "No está cerrado, falta hacerlo"}
        </button>
      </div>
    </div>
  );
}

/** Acepta de una vez las propuestas de un mail o una reunión que ya tienen todo. */
export function AcceptAll({ itemIds }: { itemIds: string[] }) {
  const { pending, call } = useOp();
  return (
    <button
      type="button"
      className="ghost"
      disabled={pending}
      onClick={async () => {
        const value = (await call("approveItems", { itemIds })) as { problems: string[] } | undefined;
        if (!value) return;
        if (value.problems.length) notify(`Aceptadas, pero no todas llegaron al Tablero. ${value.problems[0]}. Están en «Para el Tablero»`, true);
        else notify(`Listo: aceptaste ${itemIds.length}`);
      }}
    >
      Aceptar las {itemIds.length}
    </button>
  );
}

/** Acciones de una tarea aprobada. En cola no se ofrece pasarla a mano: podría quedar dos veces. */
export function TaskToLoad({ task, text, connected }: { task: { id: string; title: string; tableroState: string | null }; text: string; connected: boolean }) {
  const queued = connected && task.tableroState === "queued";
  return (
    <div className="row">
      {!queued && <CopyButton text={text} />}
      {!queued && <OpButton op="setLoaded" input={{ itemIds: [task.id], loaded: true }} label="Ya la cargué" kind={connected ? "ghost" : "solid"} done="Marcada como cargada en el Tablero" />}
      {connected && <OpButton op="sendToTablero" input={{ itemIds: [task.id] }} label={task.tableroState === null ? "Mandar al Tablero" : "Reintentar"} kind={queued ? "ghost" : "solid"} done="En unos segundos aparece en el Tablero" />}
    </div>
  );
}

"use client";

import { useState } from "react";
import type { Pickers } from "@/server/queries";
import { CopyButton, OpButton, OpForm, SaveSelect, useOp } from "./kit";

export function CaptureForm({ clients }: { clients: { id: string; name: string }[] }) {
  return (
    <OpForm op="createCapture" submit="Mandar a la IA" done="Listo: la IA lo está leyendo">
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

export function ProposalCard({ item, pickers }: { item: Item; pickers: Pickers }) {
  const { pending, call } = useOp();
  const [showQuote, setShowQuote] = useState(false);
  const input = { itemId: item.id };
  const brands = pickers.brands.filter((brand) => brand.clientId === item.clientId).map((brand) => ({ id: brand.id, name: brand.tableroKey ? `${brand.name} (${brand.tableroKey})` : brand.name }));
  const services = pickers.services.filter((service) => service.active || service.key === item.service).map((service) => ({ id: service.key, name: service.name }));
  const missing =
    !item.clientId ? "Falta el cliente" : item.kind === "task" && !item.brandId ? "Falta la marca" : item.kind === "task" && !item.assigneeId ? "Falta el responsable" : null;

  return (
    <div className={`card stack proposal${item.kind === "decision" ? " decision" : ""}`}>
      <div className="row between">
        <span className={item.kind === "task" ? "pill" : "pill gray"}>{item.kind === "task" ? "Tarea" : "Decisión del cliente"}</span>
        {missing && <span className="pill coral">{missing}</span>}
      </div>
      <input
        className="title"
        aria-label="Título"
        defaultValue={item.title}
        onBlur={(event) => {
          const title = event.target.value.trim();
          if (title && title !== item.title) void call("updateItem", { ...input, title });
        }}
      />
      {item.detail && <p className="muted" style={{ margin: 0 }}>{item.detail}</p>}
      {item.quote && (
        <div>
          <button type="button" className="ghost" style={{ minHeight: 30, padding: "2px 8px", fontSize: 13 }} onClick={() => setShowQuote(!showQuote)}>
            {showQuote ? "Ocultar de dónde sale" : "Ver de dónde sale"}
          </button>
          {showQuote && <div className="quote">{item.quote}</div>}
        </div>
      )}
      <div className="fields">
        <SaveSelect op="updateItem" input={input} field="kind" value={item.kind} options={[{ id: "task", name: "Tarea" }, { id: "decision", name: "Decisión" }]} label="Tipo" />
        <SaveSelect op="updateItem" input={input} field="clientId" value={item.clientId} options={pickers.clients} empty="Elegí el cliente" label="Cliente" />
        <SaveSelect op="updateItem" input={input} field="brandId" value={item.brandId} options={brands} empty={item.kind === "task" ? "Elegí la marca" : "Todas las marcas"} label="Marca" />
        <SaveSelect op="updateItem" input={input} field="service" value={item.service} options={services} empty="Sin servicio" label="Servicio" />
        {item.kind === "task" && (
          <>
            <SaveSelect op="updateItem" input={input} field="assigneeId" value={item.assigneeId} options={pickers.team} empty="Elegí quién" label="Responsable" />
            <label>
              Vence
              <input type="date" defaultValue={item.dueDate ?? ""} onBlur={(event) => event.target.value !== (item.dueDate ?? "") && void call("updateItem", { ...input, dueDate: event.target.value || null })} />
            </label>
          </>
        )}
      </div>
      <div className="row">
        <button type="button" disabled={pending || Boolean(missing)} onClick={() => call("approveItem", input, item.kind === "task" ? "Tarea aprobada: está en «Para el Tablero»" : "Decisión guardada en la ficha del cliente")}>
          Aprobar
        </button>
        <OpButton op="discardItems" input={{ itemIds: [item.id] }} label="Descartar" kind="danger" />
      </div>
    </div>
  );
}

export function TaskToLoad({ task, text }: { task: { id: string; title: string }; text: string }) {
  return (
    <div className="row">
      <CopyButton text={text} />
      <OpButton op="setLoaded" input={{ itemIds: [task.id], loaded: true }} label="Ya la cargué" kind="solid" done="Marcada como cargada en el Tablero" />
    </div>
  );
}

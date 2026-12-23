"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { run } from "@/server/actions";
import { NoteView } from "./note-view";
import { notify, OpButton, useOp } from "./kit";

type Note = { id: string; title: string; meetingDate: string; attendees: string; brandId: string | null; body: string; processedAt: Date | null };

const LIST = /^(\s*)(- \[[ x]\] |- |\d+\. )/;

/**
 * Anotador estilo Notion: se escribe libre y estos atajos dan formato:
 * «# » título, «- » viñeta, «[] » casilla. Enter continúa la lista; Enter en un ítem vacío la corta.
 */
export function NoteEditor({ note, brands, processed }: { note: Note; brands: { id: string; name: string }[]; processed: boolean }) {
  const router = useRouter();
  const [body, setBody] = useState(note.body);
  const [fields, setFields] = useState({ title: note.title, meetingDate: note.meetingDate, attendees: note.attendees, brandId: note.brandId ?? "" });
  const [status, setStatus] = useState<"saved" | "dirty" | "saving" | "error">("saved");
  const [preview, setPreview] = useState(false);
  const pending = useRef<Record<string, unknown>>({});
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const area = useRef<HTMLTextAreaElement>(null);
  // Posición del cursor a aplicar apenas React pinta el texto nuevo (antes de la próxima tecla).
  const caret = useRef<number | null>(null);
  const { pending: processing, call } = useOp();

  const flush = async () => {
    clearTimeout(timer.current);
    const changes = pending.current;
    if (Object.keys(changes).length === 0) return true;
    pending.current = {};
    setStatus("saving");
    const result = await run("updateNote", { noteId: note.id, ...changes }).catch(() => ({ ok: false as const, message: "Sin conexión: no se pudo guardar" }));
    if (!result.ok) {
      pending.current = { ...changes, ...pending.current };
      setStatus("error");
      notify(result.message, true);
      return false;
    }
    setStatus(Object.keys(pending.current).length ? "dirty" : "saved");
    return true;
  };

  const queue = (changes: Record<string, unknown>) => {
    pending.current = { ...pending.current, ...changes };
    setStatus("dirty");
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void flush(), 800);
  };

  // Si se cierra la pestaña con cambios sin guardar, el navegador avisa.
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (Object.keys(pending.current).length) event.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, []);

  const changeBody = (value: string, cursor?: number) => {
    if (cursor !== undefined) caret.current = cursor;
    setBody(value);
    queue({ body: value });
  };

  useLayoutEffect(() => {
    const el = area.current;
    if (el && caret.current !== null) {
      el.selectionStart = el.selectionEnd = caret.current;
      caret.current = null;
    }
  }, [body]);

  /** Agrega o saca un prefijo al comienzo de la línea donde está el cursor. */
  const toggleLine = (prefix: string) => {
    const el = area.current;
    if (!el) return;
    const start = body.lastIndexOf("\n", el.selectionStart - 1) + 1;
    const line = body.slice(start).split("\n")[0] ?? "";
    const clean = line.replace(/^(#{1,3} |- \[[ x]\] |- )/, "");
    const next = line.startsWith(prefix) ? clean : prefix + clean;
    const value = body.slice(0, start) + next + body.slice(start + line.length);
    el.focus();
    changeBody(value, start + next.length);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    const el = event.currentTarget;
    if ((event.metaKey || event.ctrlKey) && event.key === "s") {
      event.preventDefault();
      void flush();
      return;
    }
    if (event.key !== "Enter" || event.shiftKey) return;
    const start = body.lastIndexOf("\n", el.selectionStart - 1) + 1;
    const line = body.slice(start, el.selectionStart);
    const match = line.match(LIST);
    if (!match) return;
    event.preventDefault();
    const cursor = el.selectionStart;
    // Ítem vacío: se corta la lista.
    if (line.trim() === match[0].trim()) {
      const value = body.slice(0, start) + body.slice(cursor);
      changeBody(value, start);
      return;
    }
    const number = match[2]!.match(/^(\d+)\. /);
    const marker = number ? `${Number(number[1]) + 1}. ` : match[2]!.startsWith("- [") ? "- [ ] " : "- ";
    const insert = `\n${match[1]}${marker}`;
    const value = body.slice(0, cursor) + insert + body.slice(el.selectionEnd);
    changeBody(value, cursor + insert.length);
  };

  // «[] » al comienzo de la línea se convierte en casilla.
  const onInput = (value: string, el: HTMLTextAreaElement) => {
    const start = value.lastIndexOf("\n", el.selectionStart - 1) + 1;
    if (value.slice(start, start + 3) === "[] ") {
      const fixed = value.slice(0, start) + "- [ ] " + value.slice(start + 3);
      changeBody(fixed, el.selectionStart + 3);
      return;
    }
    changeBody(value);
  };

  const label = { saved: "Guardado", dirty: "Sin guardar…", saving: "Guardando…", error: "No se pudo guardar" }[status];

  return (
    <div className="stack">
      <input
        className="note-title"
        aria-label="Título de la reunión"
        value={fields.title}
        onChange={(event) => {
          setFields({ ...fields, title: event.target.value });
          if (event.target.value.trim()) queue({ title: event.target.value });
        }}
      />
      <div className="fields">
        <label>
          Fecha
          <input type="date" value={fields.meetingDate} onChange={(event) => (setFields({ ...fields, meetingDate: event.target.value }), event.target.value && queue({ meetingDate: event.target.value }))} />
        </label>
        <label>
          Marca
          <select value={fields.brandId} onChange={(event) => (setFields({ ...fields, brandId: event.target.value }), queue({ brandId: event.target.value || null }))}>
            <option value="">Todas / no aplica</option>
            {brands.map((brand) => (
              <option key={brand.id} value={brand.id}>
                {brand.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Participantes
          <input value={fields.attendees} placeholder="Marta (cliente), Lucas, Agustín" onChange={(event) => (setFields({ ...fields, attendees: event.target.value }), queue({ attendees: event.target.value }))} />
        </label>
      </div>

      <div className="card stack note-sheet">
        <div className="row between">
          <div className="row" role="toolbar" aria-label="Formato">
            <button type="button" className="ghost tool" onClick={() => toggleLine("## ")} disabled={preview} title="Título (escribí «## »)">
              Título
            </button>
            <button type="button" className="ghost tool" onClick={() => toggleLine("- ")} disabled={preview} title="Viñeta (escribí «- »)">
              • Viñeta
            </button>
            <button type="button" className="ghost tool" onClick={() => toggleLine("- [ ] ")} disabled={preview} title="Casilla (escribí «[] »)">
              ☐ Casilla
            </button>
            <button type="button" className="ghost tool" onClick={() => setPreview(!preview)}>
              {preview ? "Editar" : "Vista"}
            </button>
          </div>
          <span className={status === "error" ? "error" : "faint"} aria-live="polite">
            {label}
          </span>
        </div>
        {preview ? (
          <NoteView body={body} />
        ) : (
          <textarea
            ref={area}
            className="note-body"
            aria-label="Notas de la reunión"
            value={body}
            placeholder={"Escribí lo que se habla.\n\n## Temas\n- Presupuesto de enero\n[] Mandar propuesta de SEO"}
            onChange={(event) => onInput(event.target.value, event.target)}
            onKeyDown={onKeyDown}
            onBlur={() => void flush()}
          />
        )}
      </div>

      <div className="row between">
        <div className="row">
          <button
            type="button"
            disabled={processing}
            onClick={async () => {
              if (!(await flush())) return;
              const value = await call("processNote", { noteId: note.id }, "Listo: la IA está leyendo la nota. Lo que encuentre aparece en «Para revisar».");
              if (value) router.refresh();
            }}
          >
            {processed ? "Procesar de nuevo" : "Procesar con IA"}
          </button>
          {processed && <Link href="/captura">Ver en «Para revisar»</Link>}
        </div>
        <OpButton op="deleteNote" input={{ noteId: note.id }} label="Borrar nota" confirm="¿Borrar la nota?" kind="danger" />
      </div>
      {processed && <p className="faint">Ya la mandaste a la IA. Si la procesás de nuevo, las propuestas pueden repetirse: descartá las que sobren.</p>}
    </div>
  );
}

export function NewNoteForm({ clients, brands, defaultClientId, today }: { clients: { id: string; name: string }[]; brands: { id: string; name: string; clientId: string }[]; defaultClientId: string; today: string }) {
  const router = useRouter();
  const [clientId, setClientId] = useState(defaultClientId);
  const { pending, call } = useOp();
  return (
    <form
      className="stack"
      onSubmit={async (event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        const value = (await call("createNote", Object.fromEntries(data))) as { noteId: string } | undefined;
        if (value) router.push(`/reuniones/${value.noteId}`);
      }}
    >
      <div className="fields">
        <label>
          Cliente
          <select name="clientId" required value={clientId} onChange={(event) => setClientId(event.target.value)}>
            <option value="">Elegí el cliente</option>
            {clients.map((client) => (
              <option key={client.id} value={client.id}>
                {client.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Marca
          <select name="brandId" defaultValue="" key={clientId}>
            <option value="">Todas / no aplica</option>
            {brands
              .filter((brand) => brand.clientId === clientId)
              .map((brand) => (
                <option key={brand.id} value={brand.id}>
                  {brand.name}
                </option>
              ))}
          </select>
        </label>
        <label>
          Título
          <input name="title" required maxLength={200} placeholder="Reunión de planificación" />
        </label>
        <label>
          Fecha
          <input name="meetingDate" type="date" required defaultValue={today} />
        </label>
      </div>
      <label>
        Participantes
        <input name="attendees" placeholder="Marta (cliente), Lucas, Agustín" />
      </label>
      <div className="row">
        <button type="submit" disabled={pending}>
          {pending ? "Abriendo…" : "Empezar a anotar"}
        </button>
      </div>
    </form>
  );
}

"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition, type ReactNode } from "react";
import { run, type OpName } from "@/server/actions";

/** Avisos breves: cualquier componente los dispara y el Toaster del layout los muestra. */
export function notify(message: string, bad = false) {
  window.dispatchEvent(new CustomEvent("turmos:toast", { detail: { message, bad } }));
}

export function Toaster() {
  const [toast, setToast] = useState<{ message: string; bad: boolean } | null>(null);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const show = (event: Event) => {
      setToast((event as CustomEvent<{ message: string; bad: boolean }>).detail);
      clearTimeout(timer);
      timer = setTimeout(() => setToast(null), 4500);
    };
    window.addEventListener("turmos:toast", show);
    return () => window.removeEventListener("turmos:toast", show);
  }, []);
  if (!toast) return null;
  return (
    <div className={`toast${toast.bad ? " bad" : ""}`} role="status">
      {toast.message}
    </div>
  );
}

/** Ejecuta una escritura y muestra el error si lo hay. Devuelve el valor si salió bien. */
export function useOp() {
  const [pending, start] = useTransition();
  const router = useRouter();
  const call = <N extends OpName>(name: N, input: unknown, okMessage?: string) =>
    new Promise<unknown>((resolve) => {
      start(async () => {
        const result = await run(name, input).catch(() => ({ ok: false as const, message: "No hay conexión con el servidor. Probá de nuevo." }));
        if (!result.ok) {
          notify(result.message, true);
          resolve(undefined);
          return;
        }
        if (okMessage) notify(okMessage);
        router.refresh();
        resolve(result.value ?? true);
      });
    });
  return { pending, call };
}

/** Lee un formulario: casillas como true/false y el resto como texto. */
function readForm(form: HTMLFormElement): Record<string, unknown> {
  const data: Record<string, unknown> = {};
  for (const element of Array.from(form.elements)) {
    if (!(element instanceof HTMLInputElement || element instanceof HTMLSelectElement || element instanceof HTMLTextAreaElement) || !element.name) continue;
    data[element.name] = element instanceof HTMLInputElement && element.type === "checkbox" ? element.checked : element.value;
  }
  return data;
}

export function OpForm({
  op,
  extra,
  children,
  submit,
  done,
  reset = true,
  onDone,
}: {
  op: OpName;
  extra?: Record<string, unknown>;
  children: ReactNode;
  submit: string;
  done?: string;
  reset?: boolean;
  onDone?: (value: unknown) => void;
}) {
  const { pending, call } = useOp();
  return (
    <form
      className="stack"
      onSubmit={async (event) => {
        event.preventDefault();
        const form = event.currentTarget;
        const value = await call(op, { ...readForm(form), ...extra }, done);
        if (value === undefined) return;
        if (reset) form.reset();
        onDone?.(value);
      }}
    >
      {children}
      <div className="row">
        <button type="submit" disabled={pending}>
          {pending ? "Guardando…" : submit}
        </button>
      </div>
    </form>
  );
}

/** Botón de una sola acción. Con confirm, el primer clic pide confirmar en el mismo botón. */
export function OpButton({ op, input, label, done, confirm, kind = "ghost" }: { op: OpName; input: unknown; label: string; done?: string; confirm?: string; kind?: "ghost" | "danger" | "solid" }) {
  const { pending, call } = useOp();
  const [asking, setAsking] = useState(false);
  return (
    <button
      type="button"
      className={kind === "solid" ? undefined : kind}
      disabled={pending}
      onClick={async () => {
        if (confirm && !asking) {
          setAsking(true);
          setTimeout(() => setAsking(false), 4000);
          return;
        }
        setAsking(false);
        await call(op, input, done);
      }}
    >
      {pending ? "…" : asking ? confirm : label}
    </button>
  );
}

/** Selector que guarda al cambiar. */
export function SaveSelect({
  op,
  input,
  field,
  value,
  options,
  empty,
  label,
}: {
  op: OpName;
  input: Record<string, unknown>;
  field: string;
  value: string | null;
  options: { id: string; name: string }[];
  empty?: string;
  label: string;
}) {
  const { pending, call } = useOp();
  return (
    <label>
      {label}
      <select value={value ?? ""} disabled={pending} onChange={(event) => call(op, { ...input, [field]: event.target.value || null })}>
        {empty !== undefined && <option value="">{empty}</option>}
        {options.map((option) => (
          <option key={option.id} value={option.id}>
            {option.name}
          </option>
        ))}
      </select>
    </label>
  );
}

export function CopyButton({ text, label = "Copiar" }: { text: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className="ghost"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setCopied(true);
          setTimeout(() => setCopied(false), 2000);
        } catch {
          notify("No se pudo copiar. Seleccioná el texto a mano.", true);
        }
      }}
    >
      {copied ? "Copiada" : label}
    </button>
  );
}

/** Refresca la página cada tantos segundos mientras haya algo procesándose. */
export function LiveRefresh({ seconds = 5 }: { seconds?: number }) {
  const router = useRouter();
  useEffect(() => {
    const timer = setInterval(() => router.refresh(), seconds * 1000);
    return () => clearInterval(timer);
  }, [router, seconds]);
  return null;
}

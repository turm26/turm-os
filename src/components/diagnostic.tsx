"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import { CASE_STATE_LABEL, LENSES, LENS_LABEL, MATURITY_DIMENSIONS, MAX_SURVEY_TASKS, SOLUTIONS, SOLUTION_LABEL, computeCase, maturityIndex, maturityStage, money, type Lens, type Solution } from "@/domain/diagnostic";
import { submitSurveyAction } from "@/server/actions";
import { CopyButton, OpButton, OpForm, SaveSelect, useOp } from "./kit";

const lensOptions = LENSES.map((lens) => ({ id: lens, name: LENS_LABEL[lens] }));
const solutionOptions = SOLUTIONS.map((solution) => ({ id: solution, name: SOLUTION_LABEL[solution] }));

// --- Diagnósticos ---

export function NewDiagnosticForm({ clients }: { clients: { id: string; name: string }[] }) {
  const router = useRouter();
  return (
    <OpForm op="createDiagnostic" submit="Abrir diagnóstico" done="Diagnóstico creado" onDone={(value) => router.push(`/diagnosticos/${(value as { diagnosticId: string }).diagnosticId}`)}>
      <div className="fields">
        <label>
          Empresa
          <input name="name" required maxLength={120} placeholder="Turm" />
        </label>
        <label>
          Cliente vinculado (opcional)
          <select name="clientId" defaultValue="">
            <option value="">Ninguno</option>
            {clients.map((client) => (
              <option key={client.id} value={client.id}>
                {client.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Costo hora cargado promedio
          <input name="costHour" type="number" min={0} step="any" defaultValue={0} />
        </label>
      </div>
    </OpForm>
  );
}

export function DiagnosticSettings({ diagnostic, clients }: { diagnostic: { id: string; name: string; clientId: string | null; costHour: number; weeksPerYear: number; notes: string }; clients: { id: string; name: string }[] }) {
  return (
    <OpForm op="updateDiagnostic" extra={{ diagnosticId: diagnostic.id }} submit="Guardar" done="Guardado" reset={false}>
      <div className="fields">
        <label>
          Empresa
          <input name="name" required maxLength={120} defaultValue={diagnostic.name} />
        </label>
        <label>
          Cliente vinculado
          <select name="clientId" defaultValue={diagnostic.clientId ?? ""}>
            <option value="">Ninguno</option>
            {clients.map((client) => (
              <option key={client.id} value={client.id}>
                {client.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Costo hora cargado promedio
          <input name="costHour" type="number" min={0} step="any" defaultValue={diagnostic.costHour} />
        </label>
        <label>
          Semanas trabajadas al año
          <input name="weeksPerYear" type="number" min={1} max={52} defaultValue={diagnostic.weeksPerYear} />
        </label>
      </div>
      <label>
        Notas
        <textarea name="notes" maxLength={8000} defaultValue={diagnostic.notes} style={{ minHeight: 80 }} placeholder="Objetivo, responsable, fechas acordadas…" />
      </label>
    </OpForm>
  );
}

export function SurveyLinkBox({ diagnosticId, url, open }: { diagnosticId: string; url: string; open: boolean }) {
  return (
    <div className="card stack">
      <div className="row between">
        <h3>Enlace de la encuesta</h3>
        <span className={open ? "pill" : "pill gray"}>{open ? "Abierta: recibe respuestas" : "Cerrada"}</span>
      </div>
      <div className="secret" style={{ overflowWrap: "anywhere" }}>{url}</div>
      <p className="faint" style={{ margin: 0 }}>
        Se responde sin cuenta y en unos 7 minutos. Quien tiene el enlace puede responder: mandalo solo al equipo y cerrala cuando terminen.
      </p>
      <div className="row">
        <CopyButton text={url} label="Copiar enlace" />
        <OpButton op="updateDiagnostic" input={{ diagnosticId, surveyOpen: !open }} label={open ? "Cerrar encuesta" : "Abrir encuesta"} kind={open ? "ghost" : "solid"} done={open ? "Encuesta cerrada" : "Encuesta abierta"} />
        <OpButton op="renewSurveyLink" input={{ diagnosticId }} label="Cambiar enlace" confirm="¿El anterior deja de andar?" done="Enlace nuevo listo" />
      </div>
    </div>
  );
}

// --- Encuesta pública ---

type Row = { task: string; hoursPerWeek: string; annoyance: string; tool: string; friction: "" | "si" | "no" };
const emptyRow = (): Row => ({ task: "", hoursPerWeek: "", annoyance: "3", tool: "", friction: "" });

export function SurveyForm({ token, company }: { token: string; company: string }) {
  const [rows, setRows] = useState<Row[]>([emptyRow(), emptyRow(), emptyRow()]);
  const [person, setPerson] = useState("");
  const [role, setRole] = useState("");
  const [onlyMe, setOnlyMe] = useState("");
  const [error, setError] = useState("");
  const [sent, setSent] = useState(false);
  const [pending, start] = useTransition();
  const set = (index: number, field: keyof Row, value: string) => setRows(rows.map((row, i) => (i === index ? { ...row, [field]: value } : row)));

  if (sent) {
    return (
      <div className="card stack">
        <h2>¡Gracias, {person}!</h2>
        <p style={{ margin: 0 }}>Tus respuestas quedaron guardadas. Con ellas vamos a ver qué tareas conviene ordenar, simplificar o automatizar en {company}.</p>
      </div>
    );
  }
  return (
    <form
      className="stack"
      onSubmit={(event) => {
        event.preventDefault();
        setError("");
        const filled = rows.filter((row) => row.task.trim());
        const missing = filled.findIndex((row) => !row.friction);
        if (missing >= 0) return setError(`En la tarea «${filled[missing]!.task.trim()}», respondé si seguido se traba o hay que rehacerla.`);
        const tasks = filled.map((row) => ({ task: row.task, hoursPerWeek: row.hoursPerWeek, annoyance: Number(row.annoyance), tool: row.tool, friction: row.friction === "si" }));
        start(async () => {
          const result = await submitSurveyAction(token, { person, role, tasks, onlyMe }).catch(() => ({ ok: false as const, message: "No hay conexión. Probá de nuevo." }));
          if (!result.ok) return setError(result.message);
          setSent(true);
        });
      }}
    >
      <div className="card stack">
        <div className="fields">
          <label>
            Tu nombre
            <input id="survey-person" value={person} onChange={(event) => setPerson(event.target.value)} required maxLength={120} autoComplete="name" />
          </label>
          <label>
            Tu rol o área
            <input id="survey-role" value={role} onChange={(event) => setRole(event.target.value)} maxLength={120} placeholder="Diseño, paid media, administración…" />
          </label>
        </div>
      </div>
      <div className="stack">
        {rows.map((row, index) => (
          <div key={index} className="card stack survey-task">
            <label>
              {index + 1}. ¿Qué tarea repetís todas las semanas?
              <input value={row.task} onChange={(event) => set(index, "task", event.target.value)} maxLength={300} placeholder="Ej.: armar el reporte mensual de un cliente" required={index === 0} />
            </label>
            <div className="fields">
              <label>
                ¿Dónde la hacés?
                <input value={row.tool} onChange={(event) => set(index, "tool", event.target.value)} maxLength={200} placeholder="Ej.: planilla, Meta Ads, mail, WhatsApp" />
              </label>
              <label>
                ¿Cuántas horas por semana te lleva?
                <input value={row.hoursPerWeek} onChange={(event) => set(index, "hoursPerWeek", event.target.value)} inputMode="decimal" placeholder="Ej.: 3" required={Boolean(row.task.trim())} />
              </label>
              <div>
                <span className="label">¿Cuánto te molesta? (1 nada, 5 mucho)</span>
                <div className="scale" role="radiogroup" aria-label={`Molestia de la tarea ${index + 1}`}>
                  {[1, 2, 3, 4, 5].map((value) => (
                    <button key={value} type="button" role="radio" aria-checked={row.annoyance === String(value)} className={row.annoyance === String(value) ? "on" : "ghost"} onClick={() => set(index, "annoyance", String(value))}>
                      {value}
                    </button>
                  ))}
                </div>
              </div>
            </div>
            <div>
              <span className="label">¿Seguido se traba, hay que rehacerla o depende de que otro te pase algo?</span>
              <div className="scale" role="radiogroup" aria-label={`Si la tarea ${index + 1} se traba`}>
                {(["si", "no"] as const).map((value) => (
                  <button key={value} type="button" role="radio" aria-checked={row.friction === value} className={row.friction === value ? "on" : "ghost"} style={{ minWidth: 64 }} onClick={() => set(index, "friction", value)}>
                    {value === "si" ? "Sí" : "No"}
                  </button>
                ))}
              </div>
            </div>
          </div>
        ))}
      </div>
      {rows.length < MAX_SURVEY_TASKS && (
        <div>
          <button type="button" className="ghost" onClick={() => setRows([...rows, emptyRow()])}>
            Agregar otra tarea
          </button>
        </div>
      )}
      <div className="card stack">
        <label>
          ¿Qué tareas creés que sabés hacer solo vos en la empresa?
          <textarea id="survey-only-me" value={onlyMe} onChange={(event) => setOnlyMe(event.target.value)} maxLength={1000} style={{ minHeight: 90 }} placeholder="Ej.: configurar las conversiones de Google Ads de un cliente. Si no hay ninguna, dejalo vacío." />
        </label>
      </div>
      {error && <p className="error">{error}</p>}
      <div>
        <button type="submit" disabled={pending}>
          {pending ? "Enviando…" : "Enviar respuestas"}
        </button>
      </div>
    </form>
  );
}

// --- Madurez ---

export function MaturityEditor({ diagnosticId, field, value, title }: { diagnosticId: string; field: "maturityStart" | "maturityEnd"; value: Record<string, number> | null; title: string }) {
  const [scores, setScores] = useState<Record<string, number>>(() => Object.fromEntries(MATURITY_DIMENSIONS.map((dimension) => [dimension.key, value?.[dimension.key] ?? 0])));
  const { pending, call } = useOp();
  const index = maturityIndex(scores)!;
  const [touched, setTouched] = useState(false);
  const blank = !value && !touched;
  return (
    <div className="card stack">
      <div className="row between">
        <h3>{title}</h3>
        <span className="pill">{value ? "Guardado" : "Sin cargar"}</span>
      </div>
      <div className="row" style={{ alignItems: "baseline" }}>
        <b style={{ fontSize: 34 }}>{blank ? "—" : index}</b>
        <span className="faint">/ 100{blank ? " · Movés los controles y guardás" : ` · ${maturityStage(index)}`}</span>
      </div>
      {MATURITY_DIMENSIONS.map((dimension) => (
        <label key={dimension.key} className="range">
          <span className="row between">
            <span>{dimension.label}</span>
            <b>{scores[dimension.key]}</b>
          </span>
          <input type="range" min={0} max={4} step={1} value={scores[dimension.key]} onChange={(event) => {
              setTouched(true);
              setScores({ ...scores, [dimension.key]: Number(event.target.value) });
            }} />
          <span className="faint">{dimension.hint}</span>
        </label>
      ))}
      <div>
        <button type="button" disabled={pending} onClick={() => call("updateDiagnostic", { diagnosticId, [field]: scores }, "Madurez guardada")}>
          Guardar
        </button>
      </div>
    </div>
  );
}

// --- Entrevistas ---

export function InterviewForm({ diagnosticId, today }: { diagnosticId: string; today: string }) {
  return (
    <OpForm op="createInterview" extra={{ diagnosticId }} submit="Mandar a la IA" done="Listo: la IA está buscando hallazgos">
      <div className="fields">
        <label>
          Persona entrevistada
          <input name="person" required maxLength={120} />
        </label>
        <label>
          Rol
          <input name="role" maxLength={120} />
        </label>
        <label>
          Fecha
          <input name="interviewDate" type="date" required defaultValue={today} />
        </label>
      </div>
      <label>
        Transcripción o notas de la entrevista
        <textarea name="transcript" required minLength={200} style={{ minHeight: 200 }} placeholder="Pegá la transcripción de Meet, las notas de Gemini o lo que anotaste." />
      </label>
    </OpForm>
  );
}

// --- Hallazgos ---

type Finding = { id: string; process: string; step: string; problem: string; lens: Lens; evidence: string; quote: string; keyPerson: boolean; dataSource: string; solution: Solution; person: string };

export function FindingCard({ finding }: { finding: Finding }) {
  const { pending, call } = useOp();
  const input = { findingId: finding.id };
  const save = (field: "process" | "problem" | "step", value: string) => {
    if (value.trim() && value.trim() !== finding[field]) void call("updateFinding", { ...input, [field]: value.trim() });
  };
  return (
    <div className="card stack proposal">
      <div className="row between">
        <span className="pill">{finding.person}</span>
        {finding.keyPerson && <span className="pill amber">Solo lo sabe una persona</span>}
      </div>
      <input className="title" aria-label="Problema" defaultValue={finding.problem} onBlur={(event) => save("problem", event.target.value)} />
      {finding.evidence && <p className="muted" style={{ margin: 0 }}>{finding.evidence}</p>}
      {finding.quote && <div className="quote">«{finding.quote}»</div>}
      <div className="fields">
        <label>
          Proceso
          <input defaultValue={finding.process} onBlur={(event) => save("process", event.target.value)} />
        </label>
        <label>
          Paso
          <input defaultValue={finding.step} onBlur={(event) => save("step", event.target.value)} />
        </label>
        <SaveSelect op="updateFinding" input={input} field="lens" value={finding.lens} options={lensOptions} label="Valor afectado" />
        <SaveSelect op="updateFinding" input={input} field="solution" value={finding.solution} options={solutionOptions} label="Solución sugerida" />
      </div>
      {finding.dataSource && <p className="faint" style={{ margin: 0 }}>Datos en: {finding.dataSource}</p>}
      <div className="row">
        <button type="button" disabled={pending} onClick={() => call("setFindingsState", { findingIds: [finding.id], state: "accepted" }, "Hallazgo aceptado")}>
          Aceptar
        </button>
        <OpButton op="setFindingsState" input={{ findingIds: [finding.id], state: "discarded" }} label="Descartar" kind="danger" />
      </div>
    </div>
  );
}

export function ManualFindingForm({ diagnosticId }: { diagnosticId: string }) {
  return (
    <OpForm op="createFinding" extra={{ diagnosticId }} submit="Agregar hallazgo" done="Hallazgo agregado">
      <div className="fields">
        <label>
          Proceso
          <input name="process" required maxLength={120} />
        </label>
        <label>
          Paso
          <input name="step" maxLength={200} />
        </label>
        <label>
          Valor afectado
          <select name="lens" defaultValue="tiempo">
            {lensOptions.map((option) => (
              <option key={option.id} value={option.id}>
                {option.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Solución sugerida
          <select name="solution" defaultValue="simplificar">
            {solutionOptions.map((option) => (
              <option key={option.id} value={option.id}>
                {option.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label>
        Problema
        <input name="problem" required maxLength={500} />
      </label>
      <label>
        Evidencia (tiempos, frecuencia, errores)
        <input name="evidence" maxLength={1000} />
      </label>
    </OpForm>
  );
}

// --- Casos ---

type CaseRow = {
  id: string;
  title: string;
  process: string;
  solution: Solution;
  state: keyof typeof CASE_STATE_LABEL;
  hoursPerWeek: number;
  people: number;
  costHour: number | null;
  freedPct: number;
  adoptionPct: number;
  toolsMonthly: number;
  maintenanceHours: number;
  implementationCost: number;
  quality: number;
  speed: number;
  growth: number;
  keyPerson: number;
  annoyance: number;
  feasibility: number;
  reuse: number;
  risk: number;
  notes: string;
};

const NUMBERS: [keyof CaseRow, string][] = [
  ["hoursPerWeek", "Horas por semana"],
  ["people", "Personas que la hacen"],
  ["freedPct", "% de tiempo que se libera"],
  ["adoptionPct", "% de adopción esperada"],
  ["toolsMonthly", "Herramientas por mes"],
  ["maintenanceHours", "Mantenimiento horas/mes"],
  ["implementationCost", "Costo de implementación"],
];
const LENS_FIELDS: [keyof CaseRow, string][] = [
  ["quality", "Calidad"],
  ["speed", "Velocidad"],
  ["growth", "Crecimiento"],
  ["keyPerson", "Riesgo de persona clave"],
];
const PRIORITY_FIELDS: [keyof CaseRow, string, string[]][] = [
  ["annoyance", "Molestia", ["Nada", "Poco", "Algo", "Bastante", "Mucho"]],
  ["feasibility", "Factibilidad", ["Muy difícil", "Difícil", "Media", "Fácil", "Muy fácil"]],
  ["reuse", "Reutilización", ["Única", "Poca", "Media", "Alta", "Total"]],
  ["risk", "Riesgo de la solución", ["Muy bajo", "Bajo", "Medio", "Alto", "Muy alto"]],
];

export function CaseEditor({ row, defaultCostHour, weeksPerYear }: { row: CaseRow; defaultCostHour: number; weeksPerYear: number }) {
  const [draft, setDraft] = useState<CaseRow>(row);
  const { pending, call } = useOp();
  const result = useMemo(() => computeCase({ ...draft, costHour: draft.costHour ?? defaultCostHour, weeksPerYear }), [draft, defaultCostHour, weeksPerYear]);
  const num = (field: keyof CaseRow, value: string) => setDraft({ ...draft, [field]: value === "" ? 0 : Number(value) });
  return (
    <form
      className="stack"
      onSubmit={async (event) => {
        event.preventDefault();
        const { id, ...fields } = draft;
        await call("updateCase", { caseId: id, ...fields, costHour: draft.costHour ?? "" }, "Caso guardado");
      }}
    >
      <div className="fields">
        <label>
          Caso
          <input value={draft.title} onChange={(event) => setDraft({ ...draft, title: event.target.value })} required maxLength={200} />
        </label>
        <label>
          Proceso
          <input value={draft.process} onChange={(event) => setDraft({ ...draft, process: event.target.value })} maxLength={120} />
        </label>
        <label>
          Solución
          <select value={draft.solution} onChange={(event) => setDraft({ ...draft, solution: event.target.value as Solution })}>
            {solutionOptions.map((option) => (
              <option key={option.id} value={option.id}>
                {option.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Estado
          <select value={draft.state} onChange={(event) => setDraft({ ...draft, state: event.target.value as CaseRow["state"] })}>
            {Object.entries(CASE_STATE_LABEL).map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
        </label>
      </div>
      <h3>Tiempo y costo</h3>
      <div className="fields">
        {NUMBERS.map(([field, label]) => (
          <label key={field}>
            {label}
            <input type="number" min={0} step="any" value={String(draft[field])} onChange={(event) => num(field, event.target.value)} />
          </label>
        ))}
        <label>
          Costo hora (vacío = el del diagnóstico)
          <input type="number" min={0} step="any" value={draft.costHour ?? ""} placeholder={String(defaultCostHour)} onChange={(event) => setDraft({ ...draft, costHour: event.target.value === "" ? null : Number(event.target.value) })} />
        </label>
      </div>
      <h3>Los otros cuatro valores (0 a 5) y la prioridad (1 a 5)</h3>
      <div className="fields">
        {LENS_FIELDS.map(([field, label]) => (
          <label key={field}>
            {label}
            <select value={String(draft[field])} onChange={(event) => num(field, event.target.value)}>
              {[0, 1, 2, 3, 4, 5].map((value) => (
                <option key={value} value={value}>
                  {value}
                </option>
              ))}
            </select>
          </label>
        ))}
        {PRIORITY_FIELDS.map(([field, label, names]) => (
          <label key={field}>
            {label}
            <select value={String(draft[field])} onChange={(event) => num(field, event.target.value)}>
              {names.map((name, index) => (
                <option key={name} value={index + 1}>
                  {index + 1} · {name}
                </option>
              ))}
            </select>
          </label>
        ))}
      </div>
      <div className="stats" style={{ marginBottom: 0 }}>
        <div className="stat">
          <b>{Math.round(result.hoursFreed).toLocaleString("es-AR")}</b>horas liberadas al año
        </div>
        <div className="stat">
          <b>{money(result.netSaving)}</b>ahorro neto anual
        </div>
        <div className="stat">
          <b>{result.paybackMonths === null ? "—" : result.paybackMonths < 1 ? "< 1" : result.paybackMonths.toFixed(1).replace(".", ",")}</b>meses de recupero
        </div>
        <div className="stat hot">
          <b>{result.score}</b>puntaje · impacto {String(result.impact).replace(".", ",")}
        </div>
      </div>
      <div className="lensbars">
        {LENSES.map((lens) => (
          <div key={lens} className="lensbar">
            <span>{LENS_LABEL[lens]}</span>
            <span className="track">
              <i className={lens === result.mainLens ? "main" : undefined} style={{ width: `${(result.lenses[lens] / 5) * 100}%` }} />
            </span>
            <b>{result.lenses[lens]}</b>
          </div>
        ))}
      </div>
      <p className={result.warn ? "notice" : "pill"} style={{ margin: 0, padding: "8px 12px", fontSize: 14 }}>
        {result.verdict}
      </p>
      <label>
        Notas (métrica a medir, criterio de éxito, responsable)
        <textarea value={draft.notes} onChange={(event) => setDraft({ ...draft, notes: event.target.value })} maxLength={4000} style={{ minHeight: 70 }} />
      </label>
      <div className="row">
        <button type="submit" disabled={pending}>
          {pending ? "Guardando…" : "Guardar caso"}
        </button>
        <OpButton op="deleteCase" input={{ caseId: row.id }} label="Borrar caso" confirm="¿Borrar el caso?" kind="danger" />
      </div>
    </form>
  );
}

export function NewCaseForm({ diagnosticId }: { diagnosticId: string }) {
  return (
    <OpForm op="createCase" extra={{ diagnosticId }} submit="Crear caso" done="Caso creado">
      <div className="fields">
        <label>
          Caso
          <input name="title" required maxLength={200} placeholder="Ej.: Reporte mensual sin copiar y pegar" />
        </label>
        <label>
          Proceso
          <input name="process" maxLength={120} />
        </label>
      </div>
    </OpForm>
  );
}

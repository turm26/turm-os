import { randomBytes } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import type { Db, Tx } from "@/db/client";
import * as t from "@/db/schema";
import { CASE_STATE_LABEL, LENSES, combinedInterviewText, rowsToTasks, taskRowsSchema, writtenAnswersSchema, writtenMissing, type Followup, MATURITY_DIMENSIONS, MAX_INTERVIEW_ATTEMPTS, MAX_TRANSCRIPT_CHARS, SOLUTIONS, initialLensScores, interviewRetryDelayMs, surveySchema, type FindingProposal, type Lens } from "@/domain/diagnostic";
import { UserError, optionalText, optionalUuid, perform, requiredText, uuidSchema, type Actor } from "./core";

/**
 * Escrituras del módulo Diagnóstico. Igual que el resto: validan, revisan permisos y dejan
 * registro. La encuesta la responde gente sin cuenta, por eso submitSurvey es del sistema.
 */

async function one<T>(rows: Promise<T[]>, missing: string): Promise<T> {
  const [row] = await rows;
  if (!row) throw new UserError(missing);
  return row;
}

const diagnosticOf = (tx: Tx, diagnosticId: string) => one(tx.select().from(t.diagnostics).where(eq(t.diagnostics.id, diagnosticId)), "No existe ese diagnóstico");

const newToken = () => randomBytes(18).toString("base64url");

const money = z.coerce.number({ error: "Poné un número" }).min(0, "No puede ser negativo").max(1e12, "Número demasiado grande");
const score = (min: number) => z.coerce.number().int().min(min, `Va de ${min} a 5`).max(5, `Va de ${min} a 5`);
const maturitySchema = z
  .object(Object.fromEntries(MATURITY_DIMENSIONS.map((dimension) => [dimension.key, z.coerce.number().int().min(0).max(4)])) as Record<string, z.ZodType<number>>)
  .nullable();

// --- Diagnósticos ---

export const createDiagnostic = (db: Db, actor: Actor, input: unknown) =>
  perform(
    db,
    actor,
    { input, schema: z.object({ name: requiredText("el nombre de la empresa", 120), clientId: optionalUuid.default(null), costHour: money.default(0) }) },
    async (tx, data, log) => {
      if (data.clientId) await one(tx.select({ id: t.clients.id }).from(t.clients).where(eq(t.clients.id, data.clientId)), "No existe ese cliente");
      const [row] = await tx
        .insert(t.diagnostics)
        .values({ name: data.name, clientId: data.clientId, costHour: data.costHour, surveyToken: newToken(), createdById: actor.id })
        .returning({ id: t.diagnostics.id });
      await log("diagnostic.create", `${actor.name} abrió el diagnóstico de ${data.name}`, data.clientId);
      return { diagnosticId: row!.id };
    },
  );

export const updateDiagnostic = (db: Db, actor: Actor, input: unknown) =>
  perform(
    db,
    actor,
    {
      input,
      schema: z.object({
        diagnosticId: uuidSchema,
        name: requiredText("el nombre de la empresa", 120).optional(),
        clientId: optionalUuid.optional(),
        costHour: money.optional(),
        weeksPerYear: z.coerce.number().int().min(1, "Entre 1 y 52 semanas").max(52, "Entre 1 y 52 semanas").optional(),
        notes: z.string().trim().max(8000, "El texto es demasiado largo").optional(),
        surveyOpen: z.boolean().optional(),
        surveyEnabled: z.boolean().optional(),
        maturityStart: maturitySchema.optional(),
        maturityEnd: maturitySchema.optional(),
        closed: z.boolean().optional(),
      }),
    },
    async (tx, data, log) => {
      const before = await diagnosticOf(tx, data.diagnosticId);
      if (data.clientId) await one(tx.select({ id: t.clients.id }).from(t.clients).where(eq(t.clients.id, data.clientId)), "No existe ese cliente");
      const { diagnosticId, closed, ...fields } = data;
      if (fields.surveyEnabled === false) fields.surveyOpen = false;
      if (fields.surveyOpen && !(fields.surveyEnabled ?? before.surveyEnabled)) throw new UserError("Este diagnóstico no usa encuesta");
      await tx
        .update(t.diagnostics)
        .set({ ...fields, ...(closed === undefined ? {} : { closedAt: closed ? new Date() : null, ...(closed ? { surveyOpen: false } : {}) }) })
        .where(eq(t.diagnostics.id, diagnosticId));
      const name = data.name ?? before.name;
      if (data.surveyEnabled !== undefined && data.surveyEnabled !== before.surveyEnabled) await log("diagnostic.survey", `${actor.name} ${data.surveyEnabled ? "activó" : "desactivó"} la encuesta del diagnóstico de ${name}`, before.clientId);
      if (data.surveyOpen !== undefined && data.surveyOpen !== before.surveyOpen) await log("diagnostic.survey", `${actor.name} ${data.surveyOpen ? "abrió" : "cerró"} la encuesta del diagnóstico de ${name}`, before.clientId);
      else if (closed !== undefined) await log("diagnostic.close", `${actor.name} ${closed ? "cerró" : "reabrió"} el diagnóstico de ${name}`, before.clientId);
      else await log("diagnostic.update", `${actor.name} editó el diagnóstico de ${name}`, before.clientId);
      return null;
    },
  );

/** Cambia el enlace de la encuesta: el anterior deja de funcionar. */
export const renewSurveyLink = (db: Db, actor: Actor, input: unknown) =>
  perform(db, actor, { input, schema: z.object({ diagnosticId: uuidSchema }) }, async (tx, data, log) => {
    const diagnostic = await diagnosticOf(tx, data.diagnosticId);
    await tx.update(t.diagnostics).set({ surveyToken: newToken() }).where(eq(t.diagnostics.id, diagnostic.id));
    await log("diagnostic.survey_link", `${actor.name} cambió el enlace de la encuesta de ${diagnostic.name}`, diagnostic.clientId);
    return null;
  });

export const deleteDiagnostic = (db: Db, actor: Actor, input: unknown) =>
  perform(db, actor, { ownerOnly: true, input, schema: z.object({ diagnosticId: uuidSchema }) }, async (tx, data, log) => {
    const diagnostic = await diagnosticOf(tx, data.diagnosticId);
    await tx.delete(t.diagnostics).where(eq(t.diagnostics.id, diagnostic.id));
    await log("diagnostic.delete", `${actor.name} borró el diagnóstico de ${diagnostic.name}`, diagnostic.clientId);
    return null;
  });

// --- Encuesta ---

/** Respuesta desde el enlace público. Lo hace el sistema: quien responde no tiene cuenta. */
export const submitSurvey = (db: Db, input: unknown) =>
  perform(db, null, { systemOnly: true, input, schema: z.object({ token: z.string().min(10).max(100), answer: surveySchema }) }, async (tx, data, log) => {
    const [diagnostic] = await tx.select().from(t.diagnostics).where(eq(t.diagnostics.surveyToken, data.token));
    if (!diagnostic) throw new UserError("Este enlace no es válido. Pedí el enlace nuevo a quien te lo mandó.");
    if (!diagnostic.surveyOpen || !diagnostic.surveyEnabled) throw new UserError("La encuesta está cerrada. Gracias igual.");
    const [response] = await tx
      .insert(t.surveyResponses)
      .values({ diagnosticId: diagnostic.id, person: data.answer.person, role: data.answer.role, onlyMe: data.answer.onlyMe })
      .returning({ id: t.surveyResponses.id });
    await tx.insert(t.surveyTasks).values(data.answer.tasks.map((task) => ({ responseId: response!.id, diagnosticId: diagnostic.id, task: task.task, hoursPerWeek: task.hoursPerWeek, annoyance: task.annoyance, tool: task.tool, friction: task.friction })));
    await log("survey.answer", `${data.answer.person} respondió la encuesta del diagnóstico de ${diagnostic.name}`, diagnostic.clientId);
    return { responseId: response!.id };
  });

export const deleteSurveyResponse = (db: Db, actor: Actor, input: unknown) =>
  perform(db, actor, { input, schema: z.object({ responseId: uuidSchema }) }, async (tx, data, log) => {
    const response = await one(tx.select().from(t.surveyResponses).where(eq(t.surveyResponses.id, data.responseId)), "No existe esa respuesta");
    const diagnostic = await diagnosticOf(tx, response.diagnosticId);
    await tx.delete(t.surveyResponses).where(eq(t.surveyResponses.id, response.id));
    await log("survey.delete", `${actor.name} borró la respuesta de ${response.person} en el diagnóstico de ${diagnostic.name}`, diagnostic.clientId);
    return null;
  });

// --- Entrevistas ---

export const createInterview = (db: Db, actor: Actor, input: unknown) =>
  perform(
    db,
    actor,
    {
      input,
      schema: z.object({
        diagnosticId: uuidSchema,
        person: requiredText("el nombre de la persona", 120),
        role: optionalText(120),
        interviewDate: z.iso.date("Fecha inválida"),
        transcript: z.string().trim().min(200, "Pegá la transcripción o las notas completas: con tan poco no hay de dónde sacar hallazgos").max(MAX_TRANSCRIPT_CHARS, "El texto es demasiado largo: dividilo en dos entrevistas"),
      }),
    },
    async (tx, data, log) => {
      const diagnostic = await diagnosticOf(tx, data.diagnosticId);
      const [row] = await tx.insert(t.interviews).values({ ...data, createdById: actor.id }).returning({ id: t.interviews.id });
      await log("interview.create", `${actor.name} cargó la entrevista a ${data.person} (diagnóstico de ${diagnostic.name})`, diagnostic.clientId);
      return { interviewId: row!.id };
    },
  );

export const retryInterview = (db: Db, actor: Actor, input: unknown) =>
  perform(db, actor, { input, schema: z.object({ interviewId: uuidSchema }) }, async (tx, data, log) => {
    const interview = await one(tx.select().from(t.interviews).where(eq(t.interviews.id, data.interviewId)), "No existe esa entrevista");
    if (interview.state !== "failed") throw new UserError("Esta entrevista no falló");
    await tx.update(t.interviews).set({ state: "pending", attempts: 0, error: null, nextAttemptAt: new Date() }).where(eq(t.interviews.id, interview.id));
    await log("interview.retry", `${actor.name} volvió a mandar a la IA la entrevista a ${interview.person}`);
    return null;
  });

export const deleteInterview = (db: Db, actor: Actor, input: unknown) =>
  perform(db, actor, { input, schema: z.object({ interviewId: uuidSchema }) }, async (tx, data, log) => {
    const interview = await one(tx.select().from(t.interviews).where(eq(t.interviews.id, data.interviewId)), "No existe esa entrevista");
    await tx.delete(t.interviews).where(eq(t.interviews.id, interview.id));
    await log("interview.delete", `${actor.name} borró la entrevista a ${interview.person} y sus hallazgos`);
    return null;
  });

/** El worker registra los hallazgos que propuso la IA, o el fallo. */
export const recordInterviewAnalysis = (
  db: Db,
  input: { interviewId: string; ok: true; findings: FindingProposal[]; model: string; inputTokens: number; outputTokens: number } | { interviewId: string; ok: false; error: string },
) =>
  perform(db, null, { systemOnly: true, input, schema: z.object({ interviewId: uuidSchema }).loose() }, async (tx, _data, log) => {
    const interview = await one(tx.select().from(t.interviews).where(eq(t.interviews.id, input.interviewId)), "No existe esa entrevista");
    if (interview.state !== "pending") return null;
    if (!input.ok) {
      const failed = interview.attempts >= MAX_INTERVIEW_ATTEMPTS;
      await tx
        .update(t.interviews)
        .set({ state: failed ? "failed" : "pending", error: input.error.slice(0, 500), nextAttemptAt: new Date(Date.now() + interviewRetryDelayMs(interview.attempts)) })
        .where(eq(t.interviews.id, interview.id));
      if (failed) await log("interview.failed", `La IA no pudo procesar la entrevista a ${interview.person}`);
      return null;
    }
    if (input.findings.length) {
      await tx.insert(t.findings).values(input.findings.map((finding) => ({ ...finding, diagnosticId: interview.diagnosticId, interviewId: interview.id })));
    }
    await tx
      .update(t.interviews)
      .set({ state: "done", error: null, processedAt: new Date(), model: input.model, inputTokens: input.inputTokens, outputTokens: input.outputTokens })
      .where(eq(t.interviews.id, interview.id));
    await log("interview.analyzed", `La IA propuso ${input.findings.length} hallazgos de la entrevista a ${interview.person}`);
    return null;
  });

// --- Hallazgos ---

export const updateFinding = (db: Db, actor: Actor, input: unknown) =>
  perform(
    db,
    actor,
    {
      input,
      schema: z.object({
        findingId: uuidSchema,
        process: z.string().trim().min(1, "Falta el proceso").max(120, "El proceso es demasiado largo").optional(),
        step: z.string().trim().max(200, "El paso es demasiado largo").optional(),
        problem: z.string().trim().min(1, "Falta el problema").max(500, "El problema es demasiado largo").optional(),
        lens: z.enum(LENSES).optional(),
        solution: z.enum(SOLUTIONS).optional(),
        evidence: z.string().trim().max(1000, "El texto es demasiado largo").optional(),
        keyPerson: z.boolean().optional(),
      }),
    },
    async (tx, data) => {
      await one(tx.select({ id: t.findings.id }).from(t.findings).where(eq(t.findings.id, data.findingId)), "No existe ese hallazgo");
      const { findingId, ...fields } = data;
      await tx.update(t.findings).set(fields).where(eq(t.findings.id, findingId));
      return null;
    },
  );

export const setFindingsState = (db: Db, actor: Actor, input: unknown) =>
  perform(
    db,
    actor,
    { input, schema: z.object({ findingIds: z.array(uuidSchema).min(1, "Elegí al menos un hallazgo").max(200), state: z.enum(["proposed", "accepted", "discarded"]) }) },
    async (tx, data, log) => {
      const rows = await tx.select({ id: t.findings.id }).from(t.findings).where(inArray(t.findings.id, data.findingIds));
      if (rows.length === 0) throw new UserError("No existen esos hallazgos");
      await tx.update(t.findings).set({ state: data.state }).where(inArray(t.findings.id, rows.map((row) => row.id)));
      const verb = { proposed: "volvió a revisión", accepted: "aceptó", discarded: "descartó" }[data.state];
      await log("finding.state", `${actor.name} ${verb} ${rows.length === 1 ? "1 hallazgo" : `${rows.length} hallazgos`}`);
      return { updated: rows.length };
    },
  );

/** Hallazgo cargado a mano (por ejemplo, de una charla sin grabar). */
export const createFinding = (db: Db, actor: Actor, input: unknown) =>
  perform(
    db,
    actor,
    {
      input,
      schema: z.object({
        diagnosticId: uuidSchema,
        process: requiredText("el proceso", 120),
        step: optionalText(200),
        problem: requiredText("el problema", 500),
        lens: z.enum(LENSES),
        solution: z.enum(SOLUTIONS),
        evidence: optionalText(1000),
      }),
    },
    async (tx, data, log) => {
      const diagnostic = await diagnosticOf(tx, data.diagnosticId);
      const [row] = await tx.insert(t.findings).values({ ...data, state: "accepted" }).returning({ id: t.findings.id });
      await log("finding.create", `${actor.name} cargó un hallazgo en el diagnóstico de ${diagnostic.name}`, diagnostic.clientId);
      return { findingId: row!.id };
    },
  );

// --- Casos ---

/** Crea un caso a partir de un proceso del mapa: toma sus hallazgos aceptados y propone puntajes. */
export const createCaseFromProcess = (db: Db, actor: Actor, input: unknown) =>
  perform(db, actor, { input, schema: z.object({ diagnosticId: uuidSchema, process: requiredText("el proceso", 120) }) }, async (tx, data, log) => {
    const diagnostic = await diagnosticOf(tx, data.diagnosticId);
    const rows = await tx
      .select()
      .from(t.findings)
      .where(and(eq(t.findings.diagnosticId, diagnostic.id), eq(t.findings.state, "accepted"), eq(t.findings.process, data.process)));
    if (rows.length === 0) throw new UserError("Ese proceso no tiene hallazgos aceptados");
    const lenses = Object.fromEntries(LENSES.map((lens) => [lens, rows.filter((row) => row.lens === lens).length])) as Record<Lens, number>;
    const counts = new Map<string, number>();
    for (const row of rows) counts.set(row.solution, (counts.get(row.solution) ?? 0) + 1);
    const solution = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]![0] as (typeof SOLUTIONS)[number];
    const title = rows.length === 1 ? rows[0]!.problem : `Mejorar ${data.process.charAt(0).toLowerCase()}${data.process.slice(1)}`;
    const [row] = await tx
      .insert(t.diagnosticCases)
      .values({ diagnosticId: diagnostic.id, title: title.slice(0, 200), process: data.process, solution, ...initialLensScores(lenses, rows.some((finding) => finding.keyPerson)) })
      .returning({ id: t.diagnosticCases.id });
    await tx.update(t.findings).set({ caseId: row!.id }).where(inArray(t.findings.id, rows.map((finding) => finding.id)));
    await log("case.create", `${actor.name} armó el caso «${title.slice(0, 80)}» en el diagnóstico de ${diagnostic.name}`, diagnostic.clientId);
    return { caseId: row!.id };
  });

export const createCase = (db: Db, actor: Actor, input: unknown) =>
  perform(db, actor, { input, schema: z.object({ diagnosticId: uuidSchema, title: requiredText("el título", 200), process: optionalText(120) }) }, async (tx, data, log) => {
    const diagnostic = await diagnosticOf(tx, data.diagnosticId);
    const [row] = await tx.insert(t.diagnosticCases).values(data).returning({ id: t.diagnosticCases.id });
    await log("case.create", `${actor.name} armó el caso «${data.title}» en el diagnóstico de ${diagnostic.name}`, diagnostic.clientId);
    return { caseId: row!.id };
  });

export const updateCase = (db: Db, actor: Actor, input: unknown) =>
  perform(
    db,
    actor,
    {
      input,
      schema: z.object({
        caseId: uuidSchema,
        title: requiredText("el título", 200).optional(),
        process: z.string().trim().max(120).optional(),
        solution: z.enum(SOLUTIONS).optional(),
        state: z.enum(["candidate", "pilot", "quick_win", "discarded"]).optional(),
        hoursPerWeek: z.coerce.number().min(0).max(500).optional(),
        people: z.coerce.number().int().min(1, "Al menos una persona").max(1000).optional(),
        costHour: z.preprocess((value) => (value === "" ? null : value), money.nullable()).optional(),
        freedPct: z.coerce.number().int().min(0).max(100).optional(),
        adoptionPct: z.coerce.number().int().min(0).max(100).optional(),
        toolsMonthly: money.optional(),
        maintenanceHours: z.coerce.number().min(0).max(500).optional(),
        implementationCost: money.optional(),
        quality: score(0).optional(),
        speed: score(0).optional(),
        growth: score(0).optional(),
        keyPerson: score(0).optional(),
        annoyance: score(1).optional(),
        feasibility: score(1).optional(),
        reuse: score(1).optional(),
        risk: score(1).optional(),
        notes: z.string().trim().max(4000).optional(),
      }),
    },
    async (tx, data, log) => {
      const before = await one(tx.select().from(t.diagnosticCases).where(eq(t.diagnosticCases.id, data.caseId)), "No existe ese caso");
      const { caseId, ...fields } = data;
      await tx.update(t.diagnosticCases).set(fields).where(eq(t.diagnosticCases.id, caseId));
      if (data.state && data.state !== before.state) await log("case.state", `${actor.name} pasó el caso «${before.title}» a ${CASE_STATE_LABEL[data.state].toLowerCase()}`);
      return null;
    },
  );

export const deleteCase = (db: Db, actor: Actor, input: unknown) =>
  perform(db, actor, { input, schema: z.object({ caseId: uuidSchema }) }, async (tx, data, log) => {
    const row = await one(tx.select().from(t.diagnosticCases).where(eq(t.diagnosticCases.id, data.caseId)), "No existe ese caso");
    await tx.delete(t.diagnosticCases).where(eq(t.diagnosticCases.id, row.id));
    await log("case.delete", `${actor.name} borró el caso «${row.title}»`);
    return null;
  });

// --- Entrevista escrita ---

export const createWrittenInterview = (db: Db, actor: Actor, input: unknown) =>
  perform(db, actor, { input, schema: z.object({ diagnosticId: uuidSchema, person: requiredText("el nombre de la persona", 120), role: optionalText(120) }) }, async (tx, data, log) => {
    const diagnostic = await diagnosticOf(tx, data.diagnosticId);
    const [row] = await tx.insert(t.writtenInterviews).values({ ...data, token: newToken(), createdById: actor.id }).returning({ id: t.writtenInterviews.id });
    await log("written.create", `${actor.name} invitó a ${data.person} a la entrevista escrita (diagnóstico de ${diagnostic.name})`, diagnostic.clientId);
    return { writtenId: row!.id };
  });

export const deleteWrittenInterview = (db: Db, actor: Actor, input: unknown) =>
  perform(db, actor, { input, schema: z.object({ writtenId: uuidSchema }) }, async (tx, data, log) => {
    const row = await one(tx.select().from(t.writtenInterviews).where(eq(t.writtenInterviews.id, data.writtenId)), "No existe esa entrevista escrita");
    await tx.delete(t.writtenInterviews).where(eq(t.writtenInterviews.id, row.id));
    if (row.responseId) await tx.delete(t.surveyResponses).where(eq(t.surveyResponses.id, row.responseId));
    await log("written.delete", `${actor.name} borró la entrevista escrita de ${row.person}`);
    return null;
  });

/** Guardado desde el enlace personal (sin cuenta). Con submit, se envía y la IA prepara el seguimiento. */
export const saveWrittenAnswers = (db: Db, input: unknown) =>
  perform(
    db,
    null,
    { systemOnly: true, input, schema: z.object({ token: z.string().min(10).max(100), answers: writtenAnswersSchema, tasks: taskRowsSchema, submit: z.boolean().default(false) }) },
    async (tx, data, log) => {
      const [row] = await tx.select().from(t.writtenInterviews).where(eq(t.writtenInterviews.token, data.token));
      if (!row) throw new UserError("Este enlace no es válido. Pedí el enlace nuevo a quien te lo mandó.");
      if (row.submittedAt) throw new UserError("Ya enviaste tus respuestas. ¡Gracias!");
      let responseId: string | null = null;
      if (data.submit) {
        const tasks = rowsToTasks(data.tasks);
        if (!tasks.ok) throw new UserError(tasks.message);
        const missing = writtenMissing(data.answers);
        if (missing) throw new UserError(missing);
        // Las tareas entran al ranking y a los casos igual que las de la encuesta.
        const [response] = await tx
          .insert(t.surveyResponses)
          .values({ diagnosticId: row.diagnosticId, person: row.person, role: row.role, onlyMe: data.answers.solo_vos.trim().slice(0, 1000), source: "entrevista" })
          .returning({ id: t.surveyResponses.id });
        responseId = response!.id;
        await tx.insert(t.surveyTasks).values(tasks.tasks.map((task) => ({ responseId: response!.id, diagnosticId: row.diagnosticId, ...task })));
      }
      await tx
        .update(t.writtenInterviews)
        .set({ answers: data.answers, tasks: data.tasks, updatedAt: new Date(), ...(data.submit ? { responseId, submittedAt: new Date(), followupState: "pending" as const, attempts: 0, nextAttemptAt: new Date() } : {}) })
        .where(eq(t.writtenInterviews.id, row.id));
      if (data.submit) await log("written.submit", `${row.person} envió su entrevista escrita`);
      return { savedAt: new Date().toISOString() };
    },
  );

export const recordFollowups = (db: Db, input: { writtenId: string; ok: true; followups: Followup[]; inputTokens: number; outputTokens: number } | { writtenId: string; ok: false; error: string }) =>
  perform(db, null, { systemOnly: true, input, schema: z.object({ writtenId: uuidSchema }).loose() }, async (tx, _data, log) => {
    const row = await one(tx.select().from(t.writtenInterviews).where(eq(t.writtenInterviews.id, input.writtenId)), "No existe esa entrevista escrita");
    if (row.followupState !== "pending") return null;
    if (!input.ok) {
      const failed = row.attempts >= MAX_INTERVIEW_ATTEMPTS;
      await tx
        .update(t.writtenInterviews)
        .set({ followupState: failed ? "failed" : "pending", error: input.error.slice(0, 500), nextAttemptAt: new Date(Date.now() + interviewRetryDelayMs(row.attempts)) })
        .where(eq(t.writtenInterviews.id, row.id));
      if (failed) await log("written.failed", `La IA no pudo preparar el seguimiento de ${row.person}`);
      return null;
    }
    await tx
      .update(t.writtenInterviews)
      .set({ followupState: "done", followups: input.followups, error: null, inputTokens: input.inputTokens, outputTokens: input.outputTokens })
      .where(eq(t.writtenInterviews.id, row.id));
    return null;
  });

export const retryFollowups = (db: Db, actor: Actor, input: unknown) =>
  perform(db, actor, { input, schema: z.object({ writtenId: uuidSchema }) }, async (tx, data) => {
    const row = await one(tx.select().from(t.writtenInterviews).where(eq(t.writtenInterviews.id, data.writtenId)), "No existe esa entrevista escrita");
    if (row.followupState !== "failed") throw new UserError("El seguimiento no falló");
    await tx.update(t.writtenInterviews).set({ followupState: "pending", attempts: 0, error: null, nextAttemptAt: new Date() }).where(eq(t.writtenInterviews.id, row.id));
    return null;
  });

/** Junta lo escrito con la charla de seguimiento (si la hubo) y lo manda a buscar hallazgos. */
export const finishWrittenInterview = (db: Db, actor: Actor, input: unknown) =>
  perform(
    db,
    actor,
    { input, schema: z.object({ writtenId: uuidSchema, call: z.string().trim().max(MAX_TRANSCRIPT_CHARS / 2, "La charla es demasiado larga").default(""), interviewDate: z.iso.date("Fecha inválida") }) },
    async (tx, data, log) => {
      const row = await one(tx.select().from(t.writtenInterviews).where(eq(t.writtenInterviews.id, data.writtenId)), "No existe esa entrevista escrita");
      if (!row.submittedAt) throw new UserError(`${row.person} todavía no envió sus respuestas`);
      if (row.interviewId) throw new UserError("Esta entrevista ya se mandó a buscar hallazgos");
      const taskList = rowsToTasks(row.tasks);
      const [interview] = await tx
        .insert(t.interviews)
        .values({ diagnosticId: row.diagnosticId, person: row.person, role: row.role, interviewDate: data.interviewDate, transcript: combinedInterviewText(row.answers, row.followups, data.call, taskList.ok ? taskList.tasks : []), createdById: actor.id })
        .returning({ id: t.interviews.id });
      await tx.update(t.writtenInterviews).set({ interviewId: interview!.id }).where(eq(t.writtenInterviews.id, row.id));
      await log("written.finish", `${actor.name} mandó a la IA la entrevista de ${row.person} (escrita${data.call ? " + charla" : ""})`);
      return { interviewId: interview!.id };
    },
  );

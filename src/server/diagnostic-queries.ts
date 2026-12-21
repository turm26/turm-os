import { and, asc, count, desc, eq, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import * as t from "@/db/schema";
import { estimateCostUsd } from "@/domain/capture";
import { computeCase, maturityIndex, processMap, rankSurveyTasks } from "@/domain/diagnostic";

/** Lecturas del módulo Diagnóstico. Ninguna escribe. */

export async function diagnosticList(db: Db) {
  const [rows, responses, interviews, cases] = await Promise.all([
    db
      .select({ id: t.diagnostics.id, name: t.diagnostics.name, surveyOpen: t.diagnostics.surveyOpen, surveyEnabled: t.diagnostics.surveyEnabled, closedAt: t.diagnostics.closedAt, createdAt: t.diagnostics.createdAt, clientName: t.clients.name })
      .from(t.diagnostics)
      .leftJoin(t.clients, eq(t.diagnostics.clientId, t.clients.id))
      .orderBy(desc(t.diagnostics.createdAt)),
    db.select({ id: t.surveyResponses.diagnosticId, n: count() }).from(t.surveyResponses).groupBy(t.surveyResponses.diagnosticId),
    db.select({ id: t.interviews.diagnosticId, n: count() }).from(t.interviews).groupBy(t.interviews.diagnosticId),
    db.select({ id: t.diagnosticCases.diagnosticId, n: count() }).from(t.diagnosticCases).groupBy(t.diagnosticCases.diagnosticId),
  ]);
  const n = (list: { id: string; n: number }[], id: string) => list.find((row) => row.id === id)?.n ?? 0;
  return rows.map((row) => ({ ...row, responses: n(responses, row.id), interviews: n(interviews, row.id), cases: n(cases, row.id) }));
}

/** Lo que ve quien abre el enlace de la encuesta: solo el nombre de la empresa y si está abierta. */
export async function surveyByToken(db: Db, token: string) {
  if (!token || token.length > 100) return null;
  const [row] = await db.select({ name: t.diagnostics.name, open: sql<boolean>`${t.diagnostics.surveyOpen} and ${t.diagnostics.surveyEnabled}` }).from(t.diagnostics).where(eq(t.diagnostics.surveyToken, token));
  return row ?? null;
}

/** Lo que ve quien abre su enlace de entrevista escrita. */
export async function writtenByToken(db: Db, token: string) {
  if (!token || token.length > 100) return null;
  const [row] = await db
    .select({ person: t.writtenInterviews.person, answers: t.writtenInterviews.answers, tasks: t.writtenInterviews.tasks, submittedAt: t.writtenInterviews.submittedAt, company: t.diagnostics.name })
    .from(t.writtenInterviews)
    .innerJoin(t.diagnostics, eq(t.writtenInterviews.diagnosticId, t.diagnostics.id))
    .where(eq(t.writtenInterviews.token, token));
  return row ?? null;
}

export async function diagnosticDetail(db: Db, diagnosticId: string) {
  const [diagnostic] = await db.select().from(t.diagnostics).where(eq(t.diagnostics.id, diagnosticId));
  if (!diagnostic) return null;
  const [client, responses, tasks, interviews, findings, cases, written] = await Promise.all([
    diagnostic.clientId ? db.select({ id: t.clients.id, name: t.clients.name }).from(t.clients).where(eq(t.clients.id, diagnostic.clientId)) : Promise.resolve([]),
    db.select().from(t.surveyResponses).where(eq(t.surveyResponses.diagnosticId, diagnosticId)).orderBy(desc(t.surveyResponses.createdAt)),
    db
      .select({ responseId: t.surveyTasks.responseId, task: t.surveyTasks.task, hoursPerWeek: t.surveyTasks.hoursPerWeek, annoyance: t.surveyTasks.annoyance, tool: t.surveyTasks.tool, friction: t.surveyTasks.friction, person: t.surveyResponses.person })
      .from(t.surveyTasks)
      .innerJoin(t.surveyResponses, eq(t.surveyTasks.responseId, t.surveyResponses.id))
      .where(eq(t.surveyTasks.diagnosticId, diagnosticId)),
    db
      .select({
        id: t.interviews.id,
        person: t.interviews.person,
        role: t.interviews.role,
        interviewDate: t.interviews.interviewDate,
        state: t.interviews.state,
        error: t.interviews.error,
        attempts: t.interviews.attempts,
        createdAt: t.interviews.createdAt,
        inputTokens: t.interviews.inputTokens,
        outputTokens: t.interviews.outputTokens,
        chars: sql<number>`length(${t.interviews.transcript})`,
      })
      .from(t.interviews)
      .where(eq(t.interviews.diagnosticId, diagnosticId))
      .orderBy(desc(t.interviews.interviewDate), desc(t.interviews.createdAt)),
    db
      .select({
        id: t.findings.id,
        interviewId: t.findings.interviewId,
        caseId: t.findings.caseId,
        process: t.findings.process,
        step: t.findings.step,
        problem: t.findings.problem,
        lens: t.findings.lens,
        evidence: t.findings.evidence,
        quote: t.findings.quote,
        keyPerson: t.findings.keyPerson,
        dataSource: t.findings.dataSource,
        solution: t.findings.solution,
        state: t.findings.state,
        person: sql<string>`coalesce(${t.interviews.person}, 'Cargado a mano')`,
      })
      .from(t.findings)
      .leftJoin(t.interviews, eq(t.findings.interviewId, t.interviews.id))
      .where(eq(t.findings.diagnosticId, diagnosticId))
      .orderBy(asc(t.findings.process), asc(t.findings.createdAt)),
    db.select().from(t.diagnosticCases).where(eq(t.diagnosticCases.diagnosticId, diagnosticId)).orderBy(asc(t.diagnosticCases.createdAt)),
    db.select().from(t.writtenInterviews).where(eq(t.writtenInterviews.diagnosticId, diagnosticId)).orderBy(asc(t.writtenInterviews.createdAt)),
  ]);

  const accepted = findings.filter((finding) => finding.state === "accepted");
  const ranking = cases
    .map((row) => ({
      ...row,
      result: computeCase({ ...row, costHour: row.costHour ?? diagnostic.costHour, weeksPerYear: diagnostic.weeksPerYear }),
      findings: accepted.filter((finding) => finding.caseId === row.id).length,
    }))
    .sort((a, b) => Number(a.state === "discarded") - Number(b.state === "discarded") || b.result.score - a.result.score);
  const usage =
    interviews.reduce((sum, row) => sum + estimateCostUsd(row.inputTokens, row.outputTokens), 0) + written.reduce((sum, row) => sum + estimateCostUsd(row.inputTokens, row.outputTokens), 0);

  return {
    diagnostic,
    client: client[0] ?? null,
    responses: responses.map((response) => ({ ...response, tasks: tasks.filter((task) => task.responseId === response.id) })),
    surveyRanking: rankSurveyTasks(tasks),
    /** Lo que cada persona cree que sabe hacer solo ella: señal de riesgo de persona clave. */
    onlyMe: responses.filter((response) => response.onlyMe.trim()).map((response) => ({ person: response.person, role: response.role, text: response.onlyMe })),
    surveyHours: Math.round(tasks.reduce((sum, task) => sum + task.hoursPerWeek, 0) * 10) / 10,
    interviews,
    written: written.map(({ answers, ...row }) => ({ ...row, answered: Object.values(answers).filter((value) => value.trim()).length, answers })),
    proposed: findings.filter((finding) => finding.state === "proposed"),
    accepted,
    discardedCount: findings.filter((finding) => finding.state === "discarded").length,
    map: processMap(accepted),
    cases: ranking,
    maturity: { start: maturityIndex(diagnostic.maturityStart), end: maturityIndex(diagnostic.maturityEnd) },
    aiCostUsd: usage,
  };
}

export async function pendingInterviewCount(db: Db): Promise<number> {
  const [row] = await db.select({ n: count() }).from(t.interviews).where(and(eq(t.interviews.state, "pending")));
  return row!.n;
}

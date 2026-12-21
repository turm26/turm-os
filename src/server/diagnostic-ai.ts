import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { and, asc, eq, lte, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import * as t from "@/db/schema";
import { DIAGNOSTIC_MODEL, FOLLOWUP_SYSTEM_PROMPT, INTERVIEW_SYSTEM_PROMPT, buildFollowupPrompt, buildInterviewPrompt, followupSchema, interviewSchema, toFindings, toFollowups, type FollowupOutput, type InterviewOutput } from "@/domain/diagnostic";
import { recordFollowups, recordInterviewAnalysis } from "./diagnostic-ops";

export interface InterviewText {
  person: string;
  role: string;
  interviewDate: string;
  transcript: string;
}

/** Lo que pide hallazgos a la IA. Las pruebas usan uno falso; producción, el de Anthropic. */
export type InterviewAnalyzer = (interview: InterviewText, knownProcesses: string[]) => Promise<{ output: InterviewOutput; model: string; inputTokens: number; outputTokens: number }>;

/** Sin ANTHROPIC_API_KEY no hay analizador: las entrevistas esperan sin procesarse. */
export function anthropicAnalyzerFromEnv(): InterviewAnalyzer | null {
  if (!process.env.ANTHROPIC_API_KEY) return null;
  const client = new Anthropic({ maxRetries: 2, timeout: 180_000 });
  const model = process.env.DIAGNOSTIC_MODEL || DIAGNOSTIC_MODEL;
  return async (interview, knownProcesses) => {
    const response = await client.messages.parse({
      model,
      max_tokens: 12000,
      system: [{ type: "text", text: INTERVIEW_SYSTEM_PROMPT, cache_control: { type: "ephemeral" } }],
      messages: [{ role: "user", content: buildInterviewPrompt(interview, knownProcesses) }],
      output_config: { effort: "low", format: zodOutputFormat(interviewSchema) },
    });
    if (response.stop_reason === "refusal") throw new Error("La IA rechazó procesar esta entrevista");
    if (response.stop_reason === "max_tokens") throw new Error("La respuesta de la IA quedó cortada");
    if (!response.parsed_output) throw new Error("La IA no devolvió el formato esperado");
    return {
      output: response.parsed_output,
      model: response.model,
      inputTokens: response.usage.input_tokens + (response.usage.cache_read_input_tokens ?? 0) + (response.usage.cache_creation_input_tokens ?? 0),
      outputTokens: response.usage.output_tokens,
    };
  };
}

/** Procesa entrevistas pendientes, una por vez, igual que la Captura: reserva corta y la IA afuera. */
export async function processPendingInterviews(analyzer: InterviewAnalyzer, db: Db, limit = 3): Promise<number> {
  let processed = 0;
  for (; processed < limit; processed++) {
    const interview = await db.transaction(async (tx) => {
      const [row] = await tx
        .select()
        .from(t.interviews)
        .where(and(eq(t.interviews.state, "pending"), lte(t.interviews.nextAttemptAt, new Date())))
        .orderBy(asc(t.interviews.nextAttemptAt))
        .limit(1)
        .for("update", { skipLocked: true });
      if (!row) return null;
      await tx
        .update(t.interviews)
        .set({ attempts: sql`${t.interviews.attempts} + 1`, nextAttemptAt: new Date(Date.now() + 10 * 60_000) })
        .where(eq(t.interviews.id, row.id));
      return { ...row, attempts: row.attempts + 1 };
    });
    if (!interview) break;

    const known = await db
      .selectDistinct({ process: t.findings.process })
      .from(t.findings)
      .where(and(eq(t.findings.diagnosticId, interview.diagnosticId), sql`${t.findings.state} <> 'discarded'`))
      .orderBy(asc(t.findings.process));
    const knownProcesses = known.map((row) => row.process);
    try {
      const result = await analyzer({ person: interview.person, role: interview.role, interviewDate: interview.interviewDate, transcript: interview.transcript }, knownProcesses);
      await recordInterviewAnalysis(db, { interviewId: interview.id, ok: true, findings: toFindings(result.output, knownProcesses), model: result.model, inputTokens: result.inputTokens, outputTokens: result.outputTokens });
    } catch (error) {
      console.error("Fallo al procesar una entrevista:", (error as Error).message);
      await recordInterviewAnalysis(db, { interviewId: interview.id, ok: false, error: (error as Error).message || "Error desconocido" });
    }
  }
  return processed;
}

/** Prepara las preguntas de seguimiento de una entrevista escrita. */
export type FollowupWriter = (written: { person: string; role: string; answers: Record<string, string> }) => Promise<{ output: FollowupOutput; inputTokens: number; outputTokens: number }>;

export function anthropicFollowupWriterFromEnv(): FollowupWriter | null {
  if (!process.env.ANTHROPIC_API_KEY) return null;
  const client = new Anthropic({ maxRetries: 2, timeout: 120_000 });
  const model = process.env.DIAGNOSTIC_MODEL || DIAGNOSTIC_MODEL;
  return async (written) => {
    const response = await client.messages.parse({
      model,
      max_tokens: 3000,
      system: [{ type: "text", text: FOLLOWUP_SYSTEM_PROMPT, cache_control: { type: "ephemeral" } }],
      messages: [{ role: "user", content: buildFollowupPrompt(written) }],
      output_config: { effort: "low", format: zodOutputFormat(followupSchema) },
    });
    if (response.stop_reason === "refusal") throw new Error("La IA rechazó procesar estas respuestas");
    if (!response.parsed_output) throw new Error("La IA no devolvió el formato esperado");
    return {
      output: response.parsed_output,
      inputTokens: response.usage.input_tokens + (response.usage.cache_read_input_tokens ?? 0) + (response.usage.cache_creation_input_tokens ?? 0),
      outputTokens: response.usage.output_tokens,
    };
  };
}

export async function processPendingFollowups(writer: FollowupWriter, db: Db, limit = 5): Promise<number> {
  let processed = 0;
  for (; processed < limit; processed++) {
    const row = await db.transaction(async (tx) => {
      const [found] = await tx
        .select()
        .from(t.writtenInterviews)
        .where(and(eq(t.writtenInterviews.followupState, "pending"), lte(t.writtenInterviews.nextAttemptAt, new Date())))
        .orderBy(asc(t.writtenInterviews.nextAttemptAt))
        .limit(1)
        .for("update", { skipLocked: true });
      if (!found) return null;
      await tx
        .update(t.writtenInterviews)
        .set({ attempts: sql`${t.writtenInterviews.attempts} + 1`, nextAttemptAt: new Date(Date.now() + 10 * 60_000) })
        .where(eq(t.writtenInterviews.id, found.id));
      return { ...found, attempts: found.attempts + 1 };
    });
    if (!row) break;
    try {
      const result = await writer({ person: row.person, role: row.role, answers: row.answers });
      await recordFollowups(db, { writtenId: row.id, ok: true, followups: toFollowups(result.output), inputTokens: result.inputTokens, outputTokens: result.outputTokens });
    } catch (error) {
      console.error("Fallo al preparar un seguimiento:", (error as Error).message);
      await recordFollowups(db, { writtenId: row.id, ok: false, error: (error as Error).message || "Error desconocido" });
    }
  }
  return processed;
}

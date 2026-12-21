import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import * as t from "@/db/schema";
import type { FollowupWriter, InterviewAnalyzer } from "@/server/diagnostic-ai";
import { processPendingFollowups, processPendingInterviews } from "@/server/diagnostic-ai";
import * as diag from "@/server/diagnostic-ops";
import { diagnosticDetail, diagnosticList, surveyByToken, writtenByToken } from "@/server/diagnostic-queries";
import { freshWorld, must } from "../helpers/world";

let world: Awaited<ReturnType<typeof freshWorld>>;
beforeEach(async () => {
  world = await freshWorld();
});

const transcript = "Entrevista con Ana. ".repeat(20) + "Lo que más odio es copiar los números de cuatro herramientas para el reporte mensual, me lleva tres horas por cliente.";

describe("diagnóstico de IA", () => {
  it("encuesta por enlace, entrevista con IA, mapa por proceso y ranking de casos", async () => {
    const { db, memberActor: actor } = world;
    const { diagnosticId } = must(await diag.createDiagnostic(db, actor, { name: "Turm", costHour: 10 }));
    const [row] = await db.select().from(t.diagnostics).where(eq(t.diagnostics.id, diagnosticId));
    const token = row!.surveyToken;
    expect(token.length).toBeGreaterThanOrEqual(20);

    // La encuesta arranca cerrada.
    const answer = { person: "Ana", role: "Diseño", tasks: [{ task: "Reporte mensual", hoursPerWeek: "3", annoyance: 5 }] };
    expect(await diag.submitSurvey(db, { token, answer })).toEqual({ ok: false, message: "La encuesta está cerrada. Gracias igual." });
    // Sin encuesta (por defecto) no se puede abrir; al activarla queda cerrada.
    expect(await diag.updateDiagnostic(db, actor, { diagnosticId, surveyOpen: true })).toEqual({ ok: false, message: "Este diagnóstico no usa encuesta" });
    must(await diag.updateDiagnostic(db, actor, { diagnosticId, surveyEnabled: true }));
    expect(await diag.submitSurvey(db, { token, answer })).toMatchObject({ ok: false });
    must(await diag.updateDiagnostic(db, actor, { diagnosticId, surveyOpen: true }));
    must(await diag.submitSurvey(db, { token, answer }));
    must(await diag.submitSurvey(db, { token, answer: { person: "Juan", onlyMe: "Configurar las conversiones", tasks: [{ task: "reporte mensual", hoursPerWeek: 2, annoyance: 3, tool: "Looker", friction: true }, { task: "Facturar", hoursPerWeek: 1, annoyance: 2 }] } }));
    expect(await diag.submitSurvey(db, { token: "otro-enlace-que-no-existe", answer })).toMatchObject({ ok: false });
    expect(await surveyByToken(db, token)).toEqual({ name: "Turm", open: true });
    // Sacar la encuesta la cierra.
    must(await diag.updateDiagnostic(db, actor, { diagnosticId, surveyEnabled: false }));
    expect(await surveyByToken(db, token)).toEqual({ name: "Turm", open: false });
    expect(await diag.submitSurvey(db, { token, answer })).toMatchObject({ ok: false });

    // Cambiar el enlace deja sin efecto el anterior.
    must(await diag.renewSurveyLink(db, actor, { diagnosticId }));
    expect(await surveyByToken(db, token)).toBeNull();

    // Dos entrevistas: la IA propone hallazgos del mismo proceso.
    expect(await diag.createInterview(db, actor, { diagnosticId, person: "Ana", interviewDate: "2027-01-05", transcript: "corto" })).toMatchObject({ ok: false });
    must(await diag.createInterview(db, actor, { diagnosticId, person: "Ana", role: "Diseño", interviewDate: "2027-01-05", transcript }));
    must(await diag.createInterview(db, actor, { diagnosticId, person: "Juan", interviewDate: "2027-01-06", transcript }));
    const seen: string[][] = [];
    const analyzer: InterviewAnalyzer = async (interview, known) => {
      seen.push(known);
      return {
        model: "fake",
        inputTokens: 1000,
        outputTokens: 100,
        output: {
          findings: [
            { process: interview.person === "Ana" ? "Reporte mensual" : "reporte mensual", step: "Juntar datos", problem: `Copia datos a mano (${interview.person})`, lens: "tiempo", evidence: "3 h por cliente", quote: "Lo que más odio", key_person: interview.person === "Juan", data_source: "Looker", solution: "automatizar" },
            { process: "Brief", step: "", problem: "Falta información para arrancar", lens: "velocidad", evidence: "", quote: "", key_person: false, data_source: "", solution: "estandarizar" },
          ],
        },
      };
    };
    expect(await processPendingInterviews(analyzer, db)).toBe(2);
    expect(seen[1]).toEqual(["Brief", "Reporte mensual"]);

    let detail = (await diagnosticDetail(db, diagnosticId))!;
    expect(detail.surveyRanking[0]).toMatchObject({ task: "Reporte mensual", hoursPerWeek: 5, people: 2, frictions: 1, tools: ["Looker"] });
    expect(detail.onlyMe).toEqual([{ person: "Juan", role: "", text: "Configurar las conversiones" }]);
    expect(detail.proposed).toHaveLength(4);
    must(await diag.setFindingsState(db, actor, { findingIds: detail.proposed.map((finding) => finding.id), state: "accepted" }));

    detail = (await diagnosticDetail(db, diagnosticId))!;
    const reporte = detail.map.find((group) => group.process === "Reporte mensual")!;
    expect(reporte).toMatchObject({ people: 2, becomesCase: true, keyPerson: true });

    const { caseId } = must(await diag.createCaseFromProcess(db, actor, { diagnosticId, process: "Reporte mensual" }));
    must(await diag.updateCase(db, actor, { caseId, hoursPerWeek: 4, people: 2, toolsMonthly: 20, maintenanceHours: 1, implementationCost: 600, quality: 3, annoyance: 4, feasibility: 4, state: "pilot" }));
    detail = (await diagnosticDetail(db, diagnosticId))!;
    expect(detail.cases[0]).toMatchObject({ title: "Mejorar reporte mensual", solution: "automatizar", state: "pilot", keyPerson: 3, findings: 2 });
    expect(detail.cases[0]!.result.score).toBe(71);
    expect(detail.map.find((group) => group.process === "Reporte mensual")!.hasCase).toBe(true);
    expect(detail.aiCostUsd).toBeGreaterThan(0);

    must(await diag.updateDiagnostic(db, actor, { diagnosticId, maturityStart: { estrategia: 1, procesos: 1, datos: 2, herramientas: 2, personas: 2, gobierno: 1 } }));
    expect((await diagnosticDetail(db, diagnosticId))!.maturity.start).toBe(38);

    const [listed] = await diagnosticList(db);
    expect(listed).toMatchObject({ name: "Turm", responses: 2, interviews: 2, cases: 1 });

    // Borrar el diagnóstico es solo del propietario y se lleva todo.
    expect(await diag.deleteDiagnostic(db, actor, { diagnosticId })).toEqual({ ok: false, message: "Solo el propietario puede hacer esto" });
    must(await diag.deleteDiagnostic(db, world.ownerActor, { diagnosticId }));
    expect(await db.select().from(t.findings)).toHaveLength(0);
  });

  it("una entrevista que falla se reintenta y después queda marcada", async () => {
    const { db, memberActor: actor } = world;
    const { diagnosticId } = must(await diag.createDiagnostic(db, actor, { name: "Acme" }));
    const { interviewId } = must(await diag.createInterview(db, actor, { diagnosticId, person: "Ana", interviewDate: "2027-01-05", transcript }));
    const broken: InterviewAnalyzer = async () => {
      throw new Error("sin conexión");
    };
    for (let attempt = 0; attempt < 5; attempt++) {
      await db.update(t.interviews).set({ nextAttemptAt: new Date(0) }).where(eq(t.interviews.id, interviewId));
      await processPendingInterviews(broken, db);
    }
    const [row] = await db.select().from(t.interviews).where(eq(t.interviews.id, interviewId));
    expect(row).toMatchObject({ state: "failed", error: "sin conexión" });
    must(await diag.retryInterview(db, actor, { interviewId }));
  });

  it("entrevista mixta: escrita por enlace, repreguntas de la IA y charla corta", async () => {
    const { db, memberActor: actor } = world;
    const { diagnosticId } = must(await diag.createDiagnostic(db, actor, { name: "Turm" }));
    const { writtenId } = must(await diag.createWrittenInterview(db, actor, { diagnosticId, person: "Ana", role: "Diseño" }));
    const [row] = await db.select().from(t.writtenInterviews).where(eq(t.writtenInterviews.id, writtenId));
    const token = row!.token;
    expect(await writtenByToken(db, token)).toMatchObject({ person: "Ana", company: "Turm", submittedAt: null });

    // Guarda solo, sin enviar; no se puede enviar incompleta.
    must(await diag.saveWrittenAnswers(db, { token, answers: { repetidas: "Reportes de campañas" } }));
    expect((await writtenByToken(db, token))!.answers).toMatchObject({ repetidas: "Reportes de campañas" });
    expect(await diag.saveWrittenAnswers(db, { token, answers: { repetidas: "Reportes" }, submit: true })).toEqual({ ok: false, message: "Cargá al menos una tarea" });
    expect(await diag.finishWrittenInterview(db, actor, { writtenId, interviewDate: "2027-01-08" })).toMatchObject({ ok: false });

    const answers = { repetidas: "Reportes de campañas", ultima_vez: "El jueves bajé los números de Meta y los pegué en la planilla", tiempos: "A veces mucho", rehacer: "Un posteo con precio viejo", solo_vos: "Las plantillas de Canva" };
    expect(await diag.saveWrittenAnswers(db, { token, answers, submit: true })).toEqual({ ok: false, message: "Cargá al menos una tarea" });
    const tasks = [
      { task: "Reporte mensual", hoursPerWeek: "3,5", annoyance: "5", tool: "Looker", friction: "si" },
      { task: "", hoursPerWeek: "", annoyance: "3", tool: "", friction: "" },
    ];
    expect(await diag.saveWrittenAnswers(db, { token, answers, tasks: [{ ...tasks[0], friction: "" }], submit: true })).toMatchObject({ ok: false });
    must(await diag.saveWrittenAnswers(db, { token, answers, tasks, submit: true }));
    // Las tareas de la entrevista suman al ranking como las de la encuesta.
    const afterSubmit = (await diagnosticDetail(db, diagnosticId))!;
    expect(afterSubmit.surveyRanking[0]).toMatchObject({ task: "Reporte mensual", hoursPerWeek: 3.5, people: 1, frictions: 1 });
    expect(afterSubmit.responses[0]).toMatchObject({ person: "Ana", source: "entrevista" });
    expect(afterSubmit.onlyMe).toEqual([{ person: "Ana", role: "Diseño", text: "Las plantillas de Canva" }]);
    expect(await diag.saveWrittenAnswers(db, { token, answers })).toEqual({ ok: false, message: "Ya enviaste tus respuestas. ¡Gracias!" });

    // La IA prepara las repreguntas.
    let seen = "";
    const writer: FollowupWriter = async (written) => {
      seen = written.answers.tiempos ?? "";
      return { inputTokens: 800, outputTokens: 80, output: { questions: [{ question: "La última vez, ¿cuántas horas te llevó el reporte?", why: "«A veces mucho» no da un tiempo" }] } };
    };
    expect(await processPendingFollowups(writer, db)).toBe(1);
    expect(seen).toBe("A veces mucho");
    let detail = (await diagnosticDetail(db, diagnosticId))!;
    expect(detail.written[0]).toMatchObject({ person: "Ana", followupState: "done", followups: [{ question: "La última vez, ¿cuántas horas te llevó el reporte?" }] });

    // Lo escrito más la charla van a buscar hallazgos como una entrevista.
    const { interviewId } = must(await diag.finishWrittenInterview(db, actor, { writtenId, interviewDate: "2027-01-08", call: "Ana: unas 3 horas por cliente, son 5 clientes." }));
    expect(await diag.finishWrittenInterview(db, actor, { writtenId, interviewDate: "2027-01-08" })).toMatchObject({ ok: false });
    const [interview] = await db.select().from(t.interviews).where(eq(t.interviews.id, interviewId));
    expect(interview!.transcript).toContain("Las plantillas de Canva");
    expect(interview!.transcript).toContain("unas 3 horas por cliente");
    expect(interview!.transcript).toContain("Reporte mensual · 3.5 h · 5/5 · Looker · se traba");
    const analyzer: InterviewAnalyzer = async () => ({ model: "fake", inputTokens: 1000, outputTokens: 100, output: { findings: [] } });
    expect(await processPendingInterviews(analyzer, db)).toBe(1);
    detail = (await diagnosticDetail(db, diagnosticId))!;
    expect(detail.aiCostUsd).toBeGreaterThan(0);

    // Borrar la entrevista escrita se lleva sus tareas.
    must(await diag.deleteWrittenInterview(db, actor, { writtenId }));
    expect((await diagnosticDetail(db, diagnosticId))!.responses).toHaveLength(0);
  });
});

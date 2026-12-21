import { describe, expect, it } from "vitest";
import { buildInterviewPrompt, combinedInterviewText, rowsToTasks, computeCase, toFollowups, writtenMissing, initialLensScores, maturityIndex, processMap, rankSurveyTasks, surveySchema, timeLens, toFindings, type CaseInput } from "@/domain/diagnostic";
import { isPublicPath } from "@/domain/request-guard";
import { aiLooksStuck } from "@/domain/text";

const base: CaseInput = { hoursPerWeek: 4, people: 2, costHour: 10, weeksPerYear: 46, freedPct: 50, adoptionPct: 70, toolsMonthly: 20, maintenanceHours: 1, implementationCost: 600, quality: 3, speed: 2, growth: 1, keyPerson: 3, annoyance: 4, feasibility: 4, reuse: 3, risk: 2 };

describe("fórmulas del método", () => {
  it("calcula horas, ahorro, recupero, impacto y puntaje como en la página del método", () => {
    const result = computeCase(base);
    expect(result.hoursFreed).toBeCloseTo(128.8);
    expect(result.netSaving).toBeCloseTo(1288 - 360);
    expect(result.paybackMonths).toBeCloseTo(600 / (928 / 12));
    expect(result.lenses).toEqual({ tiempo: 3, calidad: 3, velocidad: 2, crecimiento: 1, riesgo: 3 });
    expect(result.mainLens).toBe("tiempo");
    expect(result.impact).toBe(4);
    expect(result.score).toBe(71);
    expect(result.verdict).toMatch(/Candidato fuerte/);
  });

  it("un caso sin ahorro de horas pero con mucha mejora de calidad se justifica por ese valor", () => {
    const result = computeCase({ ...base, hoursPerWeek: 0.5, toolsMonthly: 100, quality: 5 });
    expect(result.netSaving).toBeLessThan(0);
    expect(result.paybackMonths).toBeNull();
    expect(result.mainLens).toBe("calidad");
    expect(result.verdict).toMatch(/No se paga con ahorro de horas, pero mejora calidad/);
    expect(result.warn).toBe(false);
  });

  it("riesgo alto frena el caso como primer piloto", () => {
    expect(computeCase({ ...base, risk: 4 })).toMatchObject({ warn: true, verdict: expect.stringMatching(/no como primer piloto/) });
  });

  it("valor tiempo por cortes de horas y madurez de 0 a 100", () => {
    expect([0, 10, 40, 100, 200, 400].map(timeLens)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(maturityIndex({ estrategia: 1, procesos: 1, datos: 2, herramientas: 2, personas: 2, gobierno: 1 })).toBe(38);
    expect(maturityIndex(null)).toBeNull();
    expect(initialLensScores({ tiempo: 2, calidad: 1, velocidad: 0, crecimiento: 0, riesgo: 0 }, true)).toEqual({ quality: 3, speed: 0, growth: 0, keyPerson: 3 });
  });
});

describe("encuesta", () => {
  it("valida y acepta horas con coma", () => {
    const parsed = surveySchema.parse({ person: "Ana", tasks: [{ task: "Reporte mensual", hoursPerWeek: "2,5", annoyance: "4" }] });
    expect(parsed.tasks[0]).toEqual({ task: "Reporte mensual", hoursPerWeek: 2.5, annoyance: 4, tool: "", friction: false });
    expect(parsed.onlyMe).toBe("");
    expect(surveySchema.safeParse({ person: "Ana", tasks: [] }).success).toBe(false);
    expect(surveySchema.safeParse({ person: "Ana", tasks: [{ task: "x y z", hoursPerWeek: 99, annoyance: 3 }] }).success).toBe(false);
  });

  it("junta tareas escritas igual y ordena por horas × molestia", () => {
    const ranking = rankSurveyTasks([
      { task: "Reporte mensual", hoursPerWeek: 3, annoyance: 5, person: "Ana", tool: "Looker, planilla", friction: true },
      { task: "reporte  mensual.", hoursPerWeek: 2, annoyance: 3, person: "Juan", tool: "planilla", friction: false },
      { task: "Facturar", hoursPerWeek: 1, annoyance: 2, person: "Ana" },
    ]);
    expect(ranking[0]).toEqual({ task: "Reporte mensual", hoursPerWeek: 5, annoyance: 4, people: 2, weight: 21, frictions: 1, mentions: 2, tools: ["Looker", "planilla"] });
    expect(ranking[1]!.task).toBe("Facturar");
  });

  it("el enlace de la encuesta es público y el resto no", () => {
    expect(isPublicPath("/encuesta/abcDEF123_-xyz")).toBe(true);
    expect(isPublicPath("/encuesta/corto")).toBe(false);
    expect(isPublicPath("/diagnosticos")).toBe(false);
  });
});

describe("entrevistas", () => {
  it("limpia lo que devuelve la IA y reusa los nombres de proceso conocidos", () => {
    const finding = { process: "reporte mensual a clientes", step: "Juntar datos", problem: "Copia números de 4 herramientas", lens: "tiempo" as const, evidence: "3 h por cliente", quote: "Es lo que más odio", key_person: false, data_source: "Looker", solution: "automatizar" as const };
    const result = toFindings({ findings: [finding, { ...finding }, { ...finding, problem: " " }] }, ["Reporte mensual a clientes"]);
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({ process: "Reporte mensual a clientes", keyPerson: false, dataSource: "Looker" });
  });

  it("tapa secretos y avisa los procesos conocidos", () => {
    const prompt = buildInterviewPrompt({ person: "Ana", role: "Diseño", interviewDate: "2027-01-05", transcript: "La contraseña: hunter2 está en la planilla" }, ["Brief"]);
    expect(prompt).toContain("- Brief");
    expect(prompt).not.toContain("hunter2");
  });

  it("cuenta personas distintas por proceso: con 2 o más pasa a caso", () => {
    const row = (id: string, process: string, person: string) => ({ id, process, step: "", problem: id, lens: "tiempo" as const, solution: "ia" as const, person, keyPerson: false, caseId: null });
    const map = processMap([row("a", "Brief", "Ana"), row("b", "brief", "Juan"), row("c", "Brief", "Ana"), row("d", "Facturación", "Ana")]);
    expect(map[0]).toMatchObject({ process: "Brief", people: 2, becomesCase: true, solution: "ia" });
    expect(map[0]!.findings).toHaveLength(3);
    expect(map[1]).toMatchObject({ process: "Facturación", people: 1, becomesCase: false });
  });
});

describe("entrevista escrita", () => {
  it("pide las preguntas del proceso concreto antes de enviar", () => {
    expect(writtenMissing({})).toBe("Falta responder la pregunta 2");
    expect(writtenMissing({ repetidas: "Reportes", ultima_vez: "El jueves…", tiempos: "3 h", rehacer: "Un posteo" })).toBe("Falta responder la pregunta 8");
    expect(writtenMissing({ repetidas: "Reportes", ultima_vez: "El jueves…", tiempos: "3 h", rehacer: "Un posteo", solo_vos: "Conversiones" })).toBeNull();
  });

  it("limpia las repreguntas y junta lo escrito con la charla", () => {
    const followups = toFollowups({ questions: [{ question: " ¿Cuánto tardaste? ", why: "sin tiempo" }, { question: "¿cuánto tardaste?", why: "repetida" }, { question: "", why: "vacía" }] });
    expect(followups).toEqual([{ question: "¿Cuánto tardaste?", why: "sin tiempo" }]);
    const onlyWritten = combinedInterviewText({ repetidas: "Reportes" }, followups, "  ");
    expect(onlyWritten).toContain("PARTE 1");
    expect(onlyWritten).toContain("Reportes");
    expect(onlyWritten).not.toContain("PARTE 2");
    const both = combinedInterviewText({ repetidas: "Reportes" }, followups, "Tardé 3 horas.");
    expect(both).toContain("PARTE 2. CHARLA DE SEGUIMIENTO");
    expect(both).toContain("1. ¿Cuánto tardaste?");
    expect(both).toContain("Tardé 3 horas.");
  });

  it("deja pública solo la página con enlace de la entrevista", () => {
    expect(isPublicPath("/entrevista/abcdefghijklmnop")).toBe(true);
    expect(isPublicPath("/entrevista/corto")).toBe(false);
  });
});

describe("aviso de IA demorada", () => {
  it("avisa solo si algo ya falló o espera más de 10 minutos", () => {
    const now = new Date("2027-01-05T12:00:00Z");
    expect(aiLooksStuck([], now)).toBe(false);
    expect(aiLooksStuck([{ attempts: 0, since: new Date("2027-01-05T11:55:00Z") }], now)).toBe(false);
    expect(aiLooksStuck([{ attempts: 0, since: new Date("2027-01-05T11:45:00Z") }], now)).toBe(true);
    expect(aiLooksStuck([{ attempts: 1, since: new Date("2027-01-05T11:59:00Z") }], now)).toBe(true);
  });
});

describe("tareas cargadas a mano", () => {
  it("valida igual en la encuesta y en la entrevista escrita", () => {
    const row = { task: "Reporte", hoursPerWeek: "2", annoyance: "4", tool: "", friction: "no" as const };
    expect(rowsToTasks([row, { ...row, task: " " }])).toEqual({ ok: true, tasks: [{ task: "Reporte", hoursPerWeek: 2, annoyance: 4, tool: "", friction: false }] });
    expect(rowsToTasks([{ ...row, friction: "" }])).toEqual({ ok: false, message: "En la tarea «Reporte», respondé si seguido se traba o hay que rehacerla." });
    expect(rowsToTasks([{ ...row, hoursPerWeek: "" }])).toMatchObject({ ok: false });
    expect(rowsToTasks([{ ...row, annoyance: "" }])).toEqual({ ok: false, message: "En la tarea «Reporte», marcá cuánto te molesta, de 1 a 5." });
  });
});

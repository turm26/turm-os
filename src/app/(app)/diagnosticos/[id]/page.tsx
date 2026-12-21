import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { CaseEditor, DiagnosticSettings, FindingCard, InterviewForm, ManualFindingForm, MaturityEditor, NewCaseForm, NewWrittenForm, SurveyLinkBox, WrittenCard } from "@/components/diagnostic";
import { LiveRefresh, OpButton } from "@/components/kit";
import { getDb } from "@/db/client";
import { publicOrigin } from "@/domain/request-guard";
import { CASE_STATE_LABEL, LENSES, LENS_LABEL, SOLUTION_LABEL, money } from "@/domain/diagnostic";
import { aiLooksStuck, formatDate, formatDateTime, todayInZone } from "@/domain/text";
import { diagnosticDetail } from "@/server/diagnostic-queries";
import { pickers } from "@/server/queries";

export const metadata: Metadata = { title: "Diagnóstico · Turm OS" };

const VIEWS = [
  ["resumen", "Resumen"],
  ["encuesta", "Tareas y encuesta"],
  ["entrevistas", "Entrevistas"],
  ["hallazgos", "Hallazgos y mapa"],
  ["casos", "Casos"],
] as const;
type View = (typeof VIEWS)[number][0];

export default async function DiagnosticPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ vista?: string | string[] }> }) {
  const [{ id }, { vista }] = await Promise.all([params, searchParams]);
  if (!z.uuid().safeParse(id).success) notFound();
  const db = getDb();
  const [detail, options] = await Promise.all([diagnosticDetail(db, id), pickers(db)]);
  if (!detail) notFound();
  const view: View = VIEWS.some(([key]) => key === vista) ? (vista as View) : "resumen";
  const { diagnostic } = detail;
  const host = (await headers()).get("host") ?? "localhost:3100";
  const origin = publicOrigin(host, process.env.APP_URL);
  const surveyUrl = `${origin}/encuesta/${diagnostic.surveyToken}`;
  const waiting = [...detail.interviews.filter((row) => row.state === "pending"), ...detail.written.filter((row) => row.followupState === "pending")];
  const stuck = aiLooksStuck([
    ...detail.interviews.filter((row) => row.state === "pending").map((row) => ({ attempts: row.attempts, since: row.createdAt })),
    ...detail.written.filter((row) => row.followupState === "pending").map((row) => ({ attempts: row.attempts, since: row.submittedAt })),
  ]);

  return (
    <>
      <p style={{ margin: "0 0 6px" }}>
        <Link href="/diagnosticos">Diagnósticos</Link>
        {detail.client && (
          <>
            {" · "}
            <Link href={`/clientes/${detail.client.id}`}>{detail.client.name}</Link>
          </>
        )}
      </p>
      <div className="head">
        <div>
          <h1>Diagnóstico de {diagnostic.name}</h1>
          <p>{diagnostic.closedAt ? `Cerrado el ${formatDateTime(diagnostic.closedAt)}.` : "En curso."}</p>
        </div>
      </div>
      <nav className="tabs" aria-label="Partes del diagnóstico">
        {VIEWS.map(([key, label]) => (
          <Link key={key} href={`/diagnosticos/${id}?vista=${key}`} aria-current={key === view ? "page" : undefined}>
            {key === "encuesta" && !diagnostic.surveyEnabled ? "Tareas" : label}
            {key === "hallazgos" && detail.proposed.length > 0 && <span className="count">{detail.proposed.length}</span>}
          </Link>
        ))}
      </nav>

      {view === "resumen" && (
        <>
          <div className="stats">
            <Link className="stat" href={`?vista=encuesta`}>
              <b>{detail.responses.length}</b>personas con tareas cargadas
            </Link>
            <Link className="stat" href={`?vista=encuesta`}>
              <b>{String(detail.surveyHours).replace(".", ",")}</b>horas por semana relevadas
            </Link>
            <Link className="stat" href={`?vista=entrevistas`}>
              <b>{detail.interviews.length}</b>entrevistas
            </Link>
            <Link className="stat" href={`?vista=hallazgos`}>
              <b>{detail.accepted.length}</b>hallazgos aceptados en {detail.map.length} {detail.map.length === 1 ? "proceso" : "procesos"}
            </Link>
            <Link className="stat hot" href={`?vista=casos`}>
              <b>{detail.cases.filter((row) => row.state !== "discarded").length}</b>casos en el ranking
            </Link>
          </div>
          <section>
            <h2>Cómo va el método</h2>
            <ol className="method">
              {[
                ["Relevar", "Encuesta al equipo y entrevistas de 30 minutos.", detail.responses.length > 0 && detail.interviews.length > 0],
                ["Mapear", "Hallazgos aceptados y agrupados por proceso.", detail.accepted.length > 0],
                ["Priorizar", "Casos con su solución, impacto y puntaje.", detail.cases.length > 0],
                ["Pilotear", "De 1 a 3 casos marcados como piloto.", detail.cases.some((row) => row.state === "pilot")],
                ["Decidir", "Madurez final y cierre con antes y después.", Boolean(diagnostic.closedAt)],
              ].map(([name, text, done], index) => (
                <li key={String(name)} className={done ? "done" : undefined}>
                  <b>
                    {index + 1}. {name}
                  </b>{" "}
                  <span className="muted">{text}</span>
                </li>
              ))}
            </ol>
          </section>
          <section className="grid2" style={{ alignItems: "start" }}>
            <MaturityEditor diagnosticId={id} field="maturityStart" value={diagnostic.maturityStart} title="Madurez al inicio" />
            <MaturityEditor diagnosticId={id} field="maturityEnd" value={diagnostic.maturityEnd} title="Madurez al final" />
          </section>
          <section>
            <h2>Datos del diagnóstico</h2>
            <div className="card">
              <DiagnosticSettings diagnostic={diagnostic} clients={options.clients} />
            </div>
            <div className="row" style={{ marginTop: 12 }}>
              <OpButton op="updateDiagnostic" input={{ diagnosticId: id, closed: !diagnostic.closedAt }} label={diagnostic.closedAt ? "Reabrir diagnóstico" : "Cerrar diagnóstico"} confirm={diagnostic.closedAt ? undefined : "¿Cerrarlo? También cierra la encuesta"} />
              <OpButton op="deleteDiagnostic" input={{ diagnosticId: id }} label="Borrar diagnóstico" confirm="¿Borrar todo, sin vuelta atrás?" kind="danger" />
              <span className="faint">IA usada en este diagnóstico: USD {detail.aiCostUsd.toFixed(2)} aprox.</span>
            </div>
          </section>
        </>
      )}

      {view === "encuesta" && (
        <>
          {diagnostic.surveyEnabled ? (
            <SurveyLinkBox diagnosticId={id} url={surveyUrl} open={diagnostic.surveyOpen} />
          ) : (
            <div className="row between card">
              <p className="muted" style={{ margin: 0 }}>
                Acá aparecen las tareas con horas que cada persona carga en su entrevista escrita. Este diagnóstico no usa encuesta; conviene sumarla en empresas grandes, para llegar a todos rápido.
              </p>
              <OpButton op="updateDiagnostic" input={{ diagnosticId: id, surveyEnabled: true }} label="Usar encuesta" done="Encuesta activada (cerrada)" />
            </div>
          )}
          <section style={{ marginTop: 28 }}>
            <h2>Tareas que más pesan</h2>
            <p className="muted">Peso = horas por semana × molestia, sumado entre quienes nombran la tarea. «Se traba» cuenta cuántos dijeron que seguido se traba, hay que rehacerla o depende de otro (calidad y velocidad). Las tareas escritas igual se juntan; las parecidas con otras palabras, no.</p>
            {detail.surveyRanking.length === 0 ? (
              <div className="empty">Todavía no hay respuestas.</div>
            ) : (
              <div className="scroll">
                <table>
                  <thead>
                    <tr>
                      <th>Tarea</th>
                      <th>Horas/semana</th>
                      <th>Molestia promedio</th>
                      <th>Personas</th>
                      <th>Se traba</th>
                      <th>Dónde</th>
                      <th>Peso</th>
                    </tr>
                  </thead>
                  <tbody>
                    {detail.surveyRanking.map((row) => (
                      <tr key={row.task}>
                        <td>{row.task}</td>
                        <td>{String(row.hoursPerWeek).replace(".", ",")}</td>
                        <td>{String(row.annoyance).replace(".", ",")}</td>
                        <td>{row.people}</td>
                        <td>{row.frictions === 0 ? "No" : row.mentions === 1 ? <span className="pill coral">Sí</span> : <span className="pill coral">{row.frictions} de {row.mentions}</span>}</td>
                        <td className="faint">{row.tools.join(", ")}</td>
                        <td>
                          <b>{String(row.weight).replace(".", ",")}</b>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
          <section>
            <h2>Lo que sabe hacer una sola persona</h2>
            <p className="muted">Respuestas a «¿Qué tareas creés que sabés hacer solo vos en la empresa?». Es la señal de riesgo de persona clave: conviene preguntarlo de nuevo en la entrevista.</p>
            {detail.onlyMe.length === 0 ? (
              <div className="empty">Nadie nombró tareas que sepa hacer solo.</div>
            ) : (
              <div className="grid2">
                {detail.onlyMe.map((row, index) => (
                  <div key={index} className="card process hot">
                    <b>
                      {row.person}
                      {row.role && <span className="faint"> · {row.role}</span>}
                    </b>
                    <p style={{ margin: "6px 0 0", whiteSpace: "pre-wrap" }}>{row.text}</p>
                  </div>
                ))}
              </div>
            )}
          </section>
          <section>
            <h2>Respuestas</h2>
            {detail.responses.length === 0 ? (
              <div className="empty">Nadie respondió todavía.</div>
            ) : (
              <div className="grid2">
                {detail.responses.map((response) => (
                  <div key={response.id} className="card stack">
                    <div className="row between">
                      <b>
                        {response.person}
                        {response.role && <span className="faint"> · {response.role}</span>}
                      </b>
                      {response.source === "entrevista" && <span className="pill">De la entrevista escrita</span>}
                      <OpButton op="deleteSurveyResponse" input={{ responseId: response.id }} label="Borrar" confirm="¿Borrar?" kind="danger" />
                    </div>
                    <ul style={{ margin: 0, paddingLeft: 18 }}>
                      {response.tasks.map((task, index) => (
                        <li key={index}>
                          {task.task}{" "}
                          <span className="faint">
                            · {String(task.hoursPerWeek).replace(".", ",")} h/sem · molestia {task.annoyance}
                            {task.tool && ` · en ${task.tool}`}
                          </span>
                          {task.friction && <span className="pill coral" style={{ marginLeft: 6 }}>Se traba</span>}
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            )}
          </section>
        </>
      )}

      {view === "entrevistas" && (
        <>
          <section>
            <h2>Entrevista en formato mixto</h2>
            <ol className="method" style={{ marginBottom: 16 }}>
              <li>
                <b>1. Escrita.</b> <span className="muted">Creás un enlace por persona. Responde un cuestionario guiado, con ejemplos, en 2 o 3 días; se guarda solo.</span>
              </li>
              <li>
                <b>2. Seguimiento.</b> <span className="muted">Al enviarla, la IA lee las respuestas y prepara de 3 a 6 preguntas sobre lo que quedó vago.</span>
              </li>
              <li>
                <b>3. Charla de 15 minutos.</b> <span className="muted">Repreguntás eso por Meet y pegás la transcripción. Lo escrito y la charla van juntos a buscar hallazgos.</span>
              </li>
            </ol>
            <div className="grid2" style={{ alignItems: "start" }}>
              <div className="card">
                <h3 style={{ marginBottom: 12 }}>Invitar a una persona</h3>
                <NewWrittenForm diagnosticId={id} />
              </div>
              {detail.written.map((row) => (
                <WrittenCard key={row.id} row={row} origin={origin} today={todayInZone()} />
              ))}
            </div>
          </section>
          <details className="card" style={{ marginTop: 28, marginBottom: 28 }}>
            <summary>
              <b>Cargar una entrevista sin parte escrita</b> <span className="faint">(por ejemplo, una charla de 30 minutos)</span>
            </summary>
          <div className="grid2" style={{ alignItems: "start", marginTop: 14 }}>
            <div>
              <InterviewForm diagnosticId={id} today={todayInZone()} />
            </div>
            <div className="card stack">
              <h3>Guion de 30 minutos, siempre sobre «la última vez»</h3>
              <ol className="guide">
                <li>
                  <b>Tu semana (5 min).</b> Contame qué hiciste el lunes pasado. ¿Qué se repite todas las semanas?
                </li>
                <li>
                  <b>Un proceso, la última vez (10 min).</b> ¿Cómo empezó? ¿Qué hiciste primero, y después? ¿Cuánto tardó y cuánto fue esperar?
                </li>
                <li>
                  <b>Fricciones (5 min).</b> ¿Qué tuviste que rehacer? ¿Dónde te quedás esperando a otro?
                </li>
                <li>
                  <b>Dependencia (5 min).</b> ¿Qué sabés hacer solo vos? Si faltás dos semanas, ¿qué se frena?
                </li>
                <li>
                  <b>Cierre (5 min).</b> Si pudieras sacarte una tarea de encima, ¿cuál sería?
                </li>
              </ol>
              <p className="faint" style={{ margin: 0 }}>
                No hables de IA ni de soluciones en la entrevista. Grabala en Meet con permiso y pegá acá la transcripción o las notas de Gemini.
              </p>
            </div>
          </div>
          </details>
          <section>
            <h2>Entrevistas</h2>
            {waiting.length > 0 && <LiveRefresh />}
            {stuck && <p className="notice">La IA está tardando más de lo normal. Lo reintenta sola; si sigue así, revisá que el worker esté andando y tenga la clave de la IA.</p>}
            {detail.interviews.length === 0 ? (
              <div className="empty">Todavía no hay entrevistas cargadas.</div>
            ) : (
              <div className="scroll">
                <table>
                  <thead>
                    <tr>
                      <th>Fecha</th>
                      <th>Persona</th>
                      <th>Estado</th>
                      <th>Hallazgos</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {detail.interviews.map((row) => {
                      const total = [...detail.proposed, ...detail.accepted].filter((finding) => finding.interviewId === row.id).length;
                      return (
                        <tr key={row.id}>
                          <td>{formatDate(row.interviewDate)}</td>
                          <td>
                            {row.person}
                            {row.role && <div className="faint">{row.role}</div>}
                          </td>
                          <td>
                            {row.state === "pending" && <span className="pill amber">La IA la está leyendo</span>}
                            {row.state === "done" && <span className="pill">Procesada</span>}
                            {row.state === "failed" && (
                              <>
                                <span className="pill coral">No se pudo procesar</span>
                                <div className="faint">{row.error}</div>
                              </>
                            )}
                          </td>
                          <td>{total}</td>
                          <td>
                            <div className="row">
                              {row.state === "failed" && <OpButton op="retryInterview" input={{ interviewId: row.id }} label="Reintentar" kind="solid" />}
                              <OpButton op="deleteInterview" input={{ interviewId: row.id }} label="Borrar" confirm="¿Borrar con sus hallazgos?" kind="danger" />
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}

      {view === "hallazgos" && (
        <>
          <section>
            <div className="row between" style={{ marginBottom: 12 }}>
              <h2>Para revisar ({detail.proposed.length})</h2>
              {detail.proposed.length > 1 && <OpButton op="setFindingsState" input={{ findingIds: detail.proposed.map((finding) => finding.id), state: "accepted" }} label="Aceptar todos" kind="solid" done="Hallazgos aceptados" />}
            </div>
            {detail.proposed.length === 0 ? (
              <div className="empty">No hay hallazgos pendientes. Aparecen acá cuando la IA termina de leer una entrevista.</div>
            ) : (
              <div className="grid2">
                {detail.proposed.map((finding) => (
                  <FindingCard key={finding.id} finding={finding} />
                ))}
              </div>
            )}
          </section>
          <section>
            <h2>Mapa por proceso</h2>
            <p className="muted">Regla del método: un problema que aparece en 2 o más entrevistas pasa a caso. Los procesos están ordenados por cuántas personas los mencionan.</p>
            {detail.map.length === 0 ? (
              <div className="empty">Todavía no hay hallazgos aceptados.</div>
            ) : (
              <div className="stack">
                {detail.map.map((group) => (
                  <div key={group.process} className={`card stack process${group.becomesCase ? " hot" : ""}`}>
                    <div className="row between">
                      <div>
                        <h3>{group.process}</h3>
                        <span className="faint">
                          {group.people} {group.people === 1 ? "persona" : "personas"} · {group.findings.length} {group.findings.length === 1 ? "hallazgo" : "hallazgos"} · solución más sugerida: {SOLUTION_LABEL[group.solution]}
                        </span>
                      </div>
                      {group.hasCase ? (
                        <Link className="button ghost" href={`?vista=casos`}>
                          Ver caso
                        </Link>
                      ) : (
                        <OpButton op="createCaseFromProcess" input={{ diagnosticId: id, process: group.process }} label={group.becomesCase ? "Armar caso" : "Armar caso igual"} kind={group.becomesCase ? "solid" : "ghost"} done="Caso armado: está en Casos" />
                      )}
                    </div>
                    <div className="row">
                      {LENSES.filter((lens) => group.lenses[lens] > 0).map((lens) => (
                        <span key={lens} className="pill gray">
                          {LENS_LABEL[lens]}: {group.lenses[lens]}
                        </span>
                      ))}
                      {group.keyPerson && <span className="pill amber">Depende de una persona</span>}
                    </div>
                    <ul className="findings">
                      {group.findings.map((finding) => (
                        <li key={finding.id}>
                          {finding.step && <b>{finding.step}: </b>}
                          {finding.problem} <span className="faint">· {finding.person} · {SOLUTION_LABEL[finding.solution]}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            )}
          </section>
          <section>
            <details className="card">
              <summary>
                <b>Agregar un hallazgo a mano</b>
              </summary>
              <div style={{ marginTop: 12 }}>
                <ManualFindingForm diagnosticId={id} />
              </div>
            </details>
            {detail.discardedCount > 0 && <p className="faint">Hay {detail.discardedCount} hallazgos descartados.</p>}
          </section>
        </>
      )}

      {view === "casos" && (
        <>
          <section>
            <h2>Ranking</h2>
            <p className="muted">
              Puntaje = (0,40·Impacto + 0,30·Factibilidad + 0,15·Molestia + 0,15·Reutilización − 1) ÷ 4 × 100. Impacto = el valor más alto + 0,5 por cada otro valor con 3 o más (tope 5). Los pesos son hipótesis:
              se recalibran después de los primeros diagnósticos.
            </p>
            {detail.cases.length === 0 ? (
              <div className="empty">Todavía no hay casos. Se arman desde el mapa de procesos o a mano.</div>
            ) : (
              <div className="scroll">
                <table>
                  <thead>
                    <tr>
                      <th>#</th>
                      <th>Caso</th>
                      <th>Solución</th>
                      <th>Valor principal</th>
                      <th>Ahorro neto/año</th>
                      <th>Puntaje</th>
                      <th>Estado</th>
                    </tr>
                  </thead>
                  <tbody>
                    {detail.cases.map((row, index) => (
                      <tr key={row.id}>
                        <td>{row.state === "discarded" ? "—" : index + 1}</td>
                        <td>
                          <a href={`#caso-${row.id}`}>{row.title}</a>
                          {row.process && <div className="faint">{row.process}</div>}
                        </td>
                        <td>{SOLUTION_LABEL[row.solution]}</td>
                        <td>{row.result.mainLens ? LENS_LABEL[row.result.mainLens] : "—"}</td>
                        <td>{money(row.result.netSaving)}</td>
                        <td>
                          <b>{row.result.score}</b>
                        </td>
                        <td>
                          <span className={row.state === "pilot" ? "pill amber" : row.state === "discarded" ? "pill gray" : "pill"}>{CASE_STATE_LABEL[row.state]}</span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
          {detail.cases.map((row) => (
            <section key={row.id} id={`caso-${row.id}`}>
              <details className="card" open={detail.cases.length === 1}>
                <summary>
                  <b>{row.title}</b> <span className="faint">· puntaje {row.result.score} · {row.findings} hallazgos</span>
                </summary>
                <div style={{ marginTop: 14 }}>
                  <CaseEditor row={row} defaultCostHour={diagnostic.costHour} weeksPerYear={diagnostic.weeksPerYear} />
                </div>
              </details>
            </section>
          ))}
          <section>
            <details className="card">
              <summary>
                <b>Crear un caso a mano</b>
              </summary>
              <div style={{ marginTop: 12 }}>
                <NewCaseForm diagnosticId={id} />
              </div>
            </details>
          </section>
        </>
      )}
    </>
  );
}

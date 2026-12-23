"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { getDb } from "@/db/client";
import { changePassword, destroySession, logIn } from "./auth";
import { actorOf, type Result } from "./core";
import { clearLoginFailures, loginBlocked, recordLoginFailure } from "./login-throttle";
import * as diag from "./diagnostic-ops";
import * as mail from "./mail";
import * as ops from "./ops";
import { surveyBlocked, recordSurveySubmission } from "./survey-throttle";
import { clearSessionCookie, currentUser, sessionToken, setSessionCookie } from "./session";

const UNAVAILABLE = "La base de datos no está disponible. Tus datos no se modificaron; probá de nuevo en un momento.";

/** Escrituras que la interfaz puede pedir. recordExtraction y recordTableroResult no están: son solo del worker. */
const WEB_OPS = {
  createUser: ops.createUser,
  resetPassword: ops.resetPassword,
  setUserActive: ops.setUserActive,
  createTeamMember: ops.createTeamMember,
  updateTeamMember: ops.updateTeamMember,
  createClient: ops.createClient,
  updateClient: ops.updateClient,
  createBrand: ops.createBrand,
  updateBrand: ops.updateBrand,
  deleteBrand: ops.deleteBrand,
  moveBrand: ops.moveBrand,
  deleteClient: ops.deleteClient,
  setBrandOwners: ops.setBrandOwners,
  createService: ops.createService,
  updateService: ops.updateService,
  createDecision: ops.createDecision,
  deleteDecision: ops.deleteDecision,
  createCapture: ops.createCapture,
  discardCapture: ops.discardCapture,
  retryCapture: ops.retryCapture,
  updateItem: ops.updateItem,
  approveItem: ops.approveItem,
  approveItems: ops.approveItems,
  markDone: ops.markDone,
  keepItem: ops.keepItem,
  restoreItem: ops.restoreItem,
  discardItems: ops.discardItems,
  setLoaded: ops.setLoaded,
  sendToTablero: ops.sendToTablero,
  createNote: ops.createNote,
  updateNote: ops.updateNote,
  processNote: ops.processNote,
  deleteNote: ops.deleteNote,
  disconnectMailbox: mail.disconnectMailbox,
  syncMailboxNow: mail.syncMailboxNow,
  createDiagnostic: diag.createDiagnostic,
  updateDiagnostic: diag.updateDiagnostic,
  renewSurveyLink: diag.renewSurveyLink,
  deleteDiagnostic: diag.deleteDiagnostic,
  deleteSurveyResponse: diag.deleteSurveyResponse,
  createInterview: diag.createInterview,
  retryInterview: diag.retryInterview,
  deleteInterview: diag.deleteInterview,
  updateFinding: diag.updateFinding,
  setFindingsState: diag.setFindingsState,
  createFinding: diag.createFinding,
  createCaseFromProcess: diag.createCaseFromProcess,
  createCase: diag.createCase,
  updateCase: diag.updateCase,
  deleteCase: diag.deleteCase,
  createWrittenInterview: diag.createWrittenInterview,
  deleteWrittenInterview: diag.deleteWrittenInterview,
  retryFollowups: diag.retryFollowups,
  finishWrittenInterview: diag.finishWrittenInterview,
} as const;
export type OpName = keyof typeof WEB_OPS;
type OpValue<N extends OpName> = Awaited<ReturnType<(typeof WEB_OPS)[N]>> extends Result<infer V> ? V : never;

/** Único punto de entrada de escritura desde la interfaz. */
export async function run<N extends OpName>(name: N, input: unknown): Promise<Result<OpValue<N>>> {
  if (!Object.hasOwn(WEB_OPS, name)) return { ok: false, message: "Acción desconocida" };
  try {
    const user = await currentUser();
    if (!user) return { ok: false, message: "Tu sesión venció. Volvé a iniciar sesión." };
    if (user.mustChangePassword) return { ok: false, message: "Antes cambiá tu contraseña temporal" };
    const result = (await WEB_OPS[name](getDb(), actorOf(user), input)) as Result<OpValue<N>>;
    if (result.ok) revalidatePath("/", "layout");
    return result;
  } catch (error) {
    console.error(`Fallo al ejecutar ${name}:`, (error as Error).message);
    return { ok: false, message: UNAVAILABLE };
  }
}

export type AuthResult = { ok: true; mustChangePassword?: boolean } | { ok: false; message: string };

export async function logInAction(email: string, password: string): Promise<AuthResult> {
  try {
    // Detrás de Caddy, que reemplaza lo que mande el cliente: la dirección no se puede falsear.
    const address = (await headers()).get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
    if (loginBlocked(address)) return { ok: false, message: "Demasiados intentos fallidos desde esta conexión. Probá de nuevo en 15 minutos." };
    const result = await logIn(getDb(), String(email), String(password));
    if (!result.ok) {
      recordLoginFailure(address);
      return result;
    }
    clearLoginFailures(address);
    await setSessionCookie(result.token, result.expiresAt);
    return { ok: true, mustChangePassword: result.mustChangePassword };
  } catch (error) {
    console.error("Fallo al iniciar sesión:", (error as Error).message);
    return { ok: false, message: UNAVAILABLE };
  }
}

export async function logOutAction(): Promise<void> {
  const token = await sessionToken();
  try {
    if (token) await destroySession(getDb(), token);
  } finally {
    await clearSessionCookie();
  }
}

export async function changePasswordAction(current: string, next: string): Promise<AuthResult> {
  try {
    const [user, token] = [await currentUser(), await sessionToken()];
    if (!user || !token) return { ok: false, message: "Tu sesión venció. Volvé a iniciar sesión." };
    return await changePassword(getDb(), user, token, String(current), String(next));
  } catch (error) {
    console.error("Fallo al cambiar la contraseña:", (error as Error).message);
    return { ok: false, message: UNAVAILABLE };
  }
}

/** Respuesta de la encuesta desde el enlace público: sin sesión, con límite por conexión. */
export async function submitSurveyAction(token: string, answer: unknown): Promise<{ ok: true } | { ok: false; message: string }> {
  try {
    const address = (await headers()).get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
    if (surveyBlocked(address)) return { ok: false, message: "Se mandaron demasiadas respuestas desde esta conexión. Probá de nuevo en una hora." };
    const result = await diag.submitSurvey(getDb(), { token: String(token), answer });
    if (!result.ok) return result;
    recordSurveySubmission(address);
    return { ok: true };
  } catch (error) {
    console.error("Fallo al guardar una respuesta de la encuesta:", (error as Error).message);
    return { ok: false, message: "No se pudo guardar. Probá de nuevo en un momento." };
  }
}

/** Guardado de la entrevista escrita desde el enlace personal: sin sesión. */
export async function saveWrittenAction(token: string, answers: unknown, tasks: unknown, submit: boolean): Promise<{ ok: true } | { ok: false; message: string }> {
  try {
    const result = await diag.saveWrittenAnswers(getDb(), { token: String(token), answers, tasks, submit: Boolean(submit) });
    return result.ok ? { ok: true } : result;
  } catch (error) {
    console.error("Fallo al guardar una entrevista escrita:", (error as Error).message);
    return { ok: false, message: "No se pudo guardar. Probá de nuevo en un momento." };
  }
}

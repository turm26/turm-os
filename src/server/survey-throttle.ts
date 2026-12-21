/** Límite de respuestas de la encuesta por conexión: frena que alguien llene la base desde afuera. */
const MAX_PER_WINDOW = 30;
const WINDOW_MS = 60 * 60_000;
const MAX_TRACKED = 10_000;

const submissions = new Map<string, { count: number; resetAt: number }>();

export function surveyBlocked(address: string, now = Date.now()): boolean {
  const entry = submissions.get(address);
  return Boolean(entry && entry.resetAt > now && entry.count >= MAX_PER_WINDOW);
}

export function recordSurveySubmission(address: string, now = Date.now()): void {
  if (submissions.size >= MAX_TRACKED) {
    for (const [key, entry] of submissions) if (entry.resetAt <= now) submissions.delete(key);
    if (submissions.size >= MAX_TRACKED) submissions.clear();
  }
  const entry = submissions.get(address);
  if (entry && entry.resetAt > now) entry.count++;
  else submissions.set(address, { count: 1, resetAt: now + WINDOW_MS });
}

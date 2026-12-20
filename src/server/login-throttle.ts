/**
 * Límite de intentos fallidos por dirección. Complementa el bloqueo por cuenta: frena a quien
 * prueba muchos correos, y evita el costo de calcular contraseñas para cada intento.
 */
const MAX_FAILURES = 20;
const WINDOW_MS = 15 * 60_000;
const MAX_TRACKED = 10_000;

const failures = new Map<string, { count: number; resetAt: number }>();

export function loginBlocked(address: string, now = Date.now()): boolean {
  const entry = failures.get(address);
  return Boolean(entry && entry.resetAt > now && entry.count >= MAX_FAILURES);
}

export function recordLoginFailure(address: string, now = Date.now()): void {
  if (failures.size >= MAX_TRACKED) {
    for (const [key, entry] of failures) if (entry.resetAt <= now) failures.delete(key);
    if (failures.size >= MAX_TRACKED) failures.clear();
  }
  const entry = failures.get(address);
  if (entry && entry.resetAt > now) entry.count++;
  else failures.set(address, { count: 1, resetAt: now + WINDOW_MS });
}

export function clearLoginFailures(address: string): void {
  failures.delete(address);
}

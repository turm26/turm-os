/** Pedidos al Tablero. Solo sabe crear tareas y consultar con qué se puede vincular. */

const TIMEOUT_MS = 10_000;

export const tableroReady = () => Boolean(process.env.TABLERO_URL && process.env.TABLERO_TOKEN);

/** retry: vale la pena volver a intentar sin que nadie corrija nada. */
export type TableroAnswer<T> = { ok: true; data: T } | { ok: false; message: string; retry: boolean };

export interface TableroTask {
  externalId: string;
  projectKey: string;
  title: string;
  description: string;
  dueDate: string | null;
  assigneeEmail: string;
  approvedByEmail: string;
}
export interface TableroDirectory {
  projects: { key: string; name: string }[];
  people: { name: string; email: string | null }[];
}

async function request<T>(init: RequestInit): Promise<TableroAnswer<T>> {
  let response: Response;
  let body: { ok?: boolean; code?: string; message?: string; data?: T } | null;
  try {
    response = await fetch(`${process.env.TABLERO_URL!.replace(/\/+$/, "")}/api/turm-os/tasks`, {
      ...init,
      headers: { authorization: `Bearer ${process.env.TABLERO_TOKEN}`, "content-type": "application/json" },
      cache: "no-store",
      // La clave no debe seguir un desvío a otra dirección.
      redirect: "manual",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    body = (await response.json().catch(() => null)) as typeof body;
  } catch {
    return { ok: false, message: "El Tablero no responde", retry: true };
  }
  if (response.ok && body?.ok && body.data) return { ok: true, data: body.data };
  // Con código, el Tablero entendió el pedido y lo rechazó: repetirlo igual no sirve.
  if (body?.code && body.message && response.status < 500) return { ok: false, message: body.message, retry: false };
  if (response.status === 401) return { ok: false, message: "El Tablero no aceptó la clave de conexión", retry: true };
  return { ok: false, message: body?.message ?? `El Tablero respondió con un error (${response.status})`, retry: true };
}

export const createTableroTask = (task: TableroTask) => request<{ key: string; url: string; created: boolean }>({ method: "POST", body: JSON.stringify(task) });
export const tableroDirectory = () => request<TableroDirectory>({ method: "GET" });

import { z } from "zod";
import type { Db, Tx } from "@/db/client";
import * as t from "@/db/schema";

/**
 * Único punto de escritura: valida, revisa permisos, corre todo en una transacción y deja
 * constancia en el registro de cambios. Un actor null es el propio sistema (el worker).
 */

export interface Actor {
  id: string;
  name: string;
  role: "owner" | "member";
}

export type Result<T = null> = { ok: true; value: T } | { ok: false; message: string };

/** Error pensado para mostrarse tal cual a quien usa la app. */
export class UserError extends Error {}

export type Log = (action: string, summary: string, clientId?: string | null) => Promise<void>;

export async function perform<S extends z.ZodType, T>(
  db: Db,
  actor: Actor | null,
  options: { schema: S; input: unknown; ownerOnly?: boolean; systemOnly?: boolean },
  run: (tx: Tx, input: z.infer<S>, log: Log) => Promise<T>,
): Promise<Result<T>> {
  if (options.systemOnly && actor) return { ok: false, message: "Esta acción la hace solo el sistema" };
  if (!options.systemOnly && !actor) return { ok: false, message: "Iniciá sesión para continuar" };
  if (options.ownerOnly && actor?.role !== "owner") return { ok: false, message: "Solo el propietario puede hacer esto" };
  const parsed = options.schema.safeParse(options.input);
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0]?.message ?? "Datos inválidos" };
  try {
    const value = await db.transaction(async (tx) => {
      const log: Log = async (action, summary, clientId = null) => {
        await tx.insert(t.activity).values({ actorId: actor?.id ?? null, actorName: actor?.name ?? "Turm OS", action, summary, clientId });
      };
      return run(tx, parsed.data, log);
    });
    return { ok: true, value };
  } catch (error) {
    if (error instanceof UserError) return { ok: false, message: error.message };
    const code = (error as { code?: string; cause?: { code?: string } }).cause?.code ?? (error as { code?: string }).code;
    if (code === "23505") return { ok: false, message: "Ya existe uno con ese nombre" };
    throw error;
  }
}

export const actorOf = (user: { id: string; name: string; role: "owner" | "member" }): Actor => ({ id: user.id, name: user.name, role: user.role });

// Validaciones comunes: mensajes en español y textos recortados.
export const requiredText = (label: string, max = 200) => z.string().trim().min(1, `Falta ${label}`).max(max, `${label[0]!.toUpperCase()}${label.slice(1)} es demasiado largo`);
export const optionalText = (max = 4000) => z.string().trim().max(max, "El texto es demasiado largo").default("");
export const uuidSchema = z.uuid("Identificador inválido");
export const optionalUuid = z.preprocess((value) => (value === "" ? null : value), z.uuid("Identificador inválido").nullable());
export const optionalDate = z.preprocess((value) => (value === "" ? null : value), z.iso.date("Fecha inválida").nullable());

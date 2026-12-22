import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

/** Cifra los permisos de Google con MAIL_TOKEN_KEY (AES-256-GCM). La clave vive en .env, no en la base. */
function vaultKey(): Buffer {
  const raw = process.env.MAIL_TOKEN_KEY ?? "";
  if (!/^[0-9a-f]{64}$/i.test(raw)) throw new Error("MAIL_TOKEN_KEY tiene que tener 64 caracteres hexadecimales (openssl rand -hex 32)");
  return Buffer.from(raw, "hex");
}

/** owner ata el texto cifrado a su casilla: copiado a otra fila no se puede abrir. */
export function seal(secret: string, owner: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", vaultKey(), iv).setAAD(Buffer.from(owner));
  const data = Buffer.concat([cipher.update(secret, "utf8"), cipher.final()]);
  return ["v1", iv.toString("base64url"), cipher.getAuthTag().toString("base64url"), data.toString("base64url")].join(".");
}

export function unseal(sealed: string, owner: string): string {
  const [version, iv, tag, data] = sealed.split(".");
  if (version !== "v1" || !iv || !tag || !data) throw new Error("Permiso guardado con un formato desconocido");
  const decipher = createDecipheriv("aes-256-gcm", vaultKey(), Buffer.from(iv, "base64url"), { authTagLength: 16 })
    .setAAD(Buffer.from(owner))
    .setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(data, "base64url")), decipher.final()]).toString("utf8");
}

export const vaultReady = () => /^[0-9a-f]{64}$/i.test(process.env.MAIL_TOKEN_KEY ?? "");

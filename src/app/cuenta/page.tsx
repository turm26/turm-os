import type { Metadata } from "next";
import Link from "next/link";
import { ChangePasswordForm } from "@/components/forms";
import { requireUser } from "@/server/session";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Tu cuenta · Turm OS" };

export default async function AccountPage() {
  const user = await requireUser({ allowTemporaryPassword: true });
  return (
    <main className="page" style={{ maxWidth: 520, margin: "0 auto" }}>
      <div className="head">
        <div>
          <h1>Tu cuenta</h1>
          <p>
            {user.name} · {user.email}
          </p>
        </div>
      </div>
      {user.mustChangePassword && <p className="notice">Estás usando una contraseña temporal. Elegí una nueva para seguir.</p>}
      <div className="card" style={{ marginTop: 14 }}>
        <ChangePasswordForm />
      </div>
      {!user.mustChangePassword && (
        <p style={{ marginTop: 16 }}>
          <Link href="/">Volver al inicio</Link>
        </p>
      )}
    </main>
  );
}

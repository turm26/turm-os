import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { LoginForm } from "@/components/forms";
import { TurmLogo } from "@/components/logo";
import { safeNextPath } from "@/domain/request-guard";
import { currentUser } from "@/server/session";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Entrar · Turm OS" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string | string[] }> }) {
  const { next } = await searchParams;
  const target = safeNextPath(typeof next === "string" ? next : null);
  if (await currentUser()) redirect(target);
  return (
    <main className="login">
      <div className="art">
        <div className="brand" style={{ fontSize: 30 }}>
          <TurmLogo onDark className="login-logo" />
          <div>
            Turm <span>OS</span>
          </div>
        </div>
        <p>
          Lo que Turm sabe y acuerda con cada cliente, <span>en un solo lugar.</span>
        </p>
      </div>
      <div className="form">
        <div className="card stack">
          <TurmLogo className="mobile-logo" />
          <h1>Entrar</h1>
          <LoginForm next={target} />
          <p className="faint">Acceso solo para las personas habilitadas. Si olvidaste tu contraseña, pedile una temporal al propietario.</p>
        </div>
      </div>
    </main>
  );
}

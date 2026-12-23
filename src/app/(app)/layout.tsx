import type { ReactNode } from "react";
import { LogoutButton } from "@/components/forms";
import { TurmLogo } from "@/components/logo";
import { Nav } from "@/components/nav";
import { getDb } from "@/db/client";
import { dashboard } from "@/server/queries";
import { requireUser } from "@/server/session";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: ReactNode }) {
  const user = await requireUser();
  const stats = await dashboard(getDb(), user);
  const links = [
    { href: "/", label: "Inicio" },
    { href: "/reuniones", label: "Reuniones" },
    { href: "/captura", label: "Para revisar", count: stats.proposed },
    { href: "/tablero", label: "Para el Tablero", count: stats.toLoad },
    { href: "/diagnosticos", label: "Diagnósticos" },
    { href: "/clientes", label: "Clientes", sep: true },
    { href: "/equipo", label: "Equipo" },
    ...(user.role === "owner"
      ? [
          { href: "/correo", label: "Correo", sep: true },
          { href: "/accesos", label: "Accesos" },
          { href: "/servicios", label: "Servicios" },
          { href: "/registro", label: "Registro de cambios" },
        ]
      : []),
  ];
  return (
    <div className="shell">
      <nav className="rail" aria-label="Secciones">
        <div className="brand">
          <TurmLogo onDark />
          <div>
            Turm <span>OS</span>
          </div>
        </div>
        <Nav links={links} />
        <div className="who">
          <a href="/cuenta" style={{ padding: 0, display: "block", fontWeight: 400 }}>
            {user.name}
          </a>
          <div style={{ marginTop: 8 }}>
            <LogoutButton />
          </div>
        </div>
      </nav>
      <main className="page">{children}</main>
    </div>
  );
}

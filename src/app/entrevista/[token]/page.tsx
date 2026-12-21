import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { WrittenForm } from "@/components/diagnostic";
import { TurmLogo } from "@/components/logo";
import { getDb } from "@/db/client";
import { writtenByToken } from "@/server/diagnostic-queries";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Entrevista · Turm", robots: { index: false, follow: false }, referrer: "no-referrer" };

export default async function WrittenPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!/^[A-Za-z0-9_-]{10,100}$/.test(token)) notFound();
  const row = await writtenByToken(getDb(), token);
  if (!row) notFound();
  return (
    <main className="survey">
      <header className="survey-head">
        <TurmLogo onDark />
        <div>
          <h1>Contanos cómo es tu trabajo, con tiempo</h1>
          <p>
            Hola, {row.person}. Esto es para el diagnóstico de {row.company}. Tomate 2 o 3 días: podés escribir un rato, cerrar y seguir después con este mismo enlace. Contá lo que pasó de verdad la última vez, con
            ejemplos y tiempos, aunque sea desordenado. No hay respuestas buenas ni malas. Después vamos a tener una charla corta para repreguntar.
          </p>
        </div>
      </header>
      <div className="survey-body">
        {row.submittedAt ? <div className="card">Ya enviaste tus respuestas. ¡Gracias!</div> : <WrittenForm token={token} person={row.person} company={row.company} initial={row.answers} initialTasks={row.tasks} />}
      </div>
    </main>
  );
}

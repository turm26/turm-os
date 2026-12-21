import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { SurveyForm } from "@/components/diagnostic";
import { TurmLogo } from "@/components/logo";
import { getDb } from "@/db/client";
import { surveyByToken } from "@/server/diagnostic-queries";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Encuesta · Turm", robots: { index: false, follow: false }, referrer: "no-referrer" };

export default async function SurveyPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!/^[A-Za-z0-9_-]{10,100}$/.test(token)) notFound();
  const survey = await surveyByToken(getDb(), token);
  if (!survey) notFound();
  return (
    <main className="survey">
      <header className="survey-head">
        <TurmLogo onDark />
        <div>
          <h1>¿Qué tareas se repiten en tu semana?</h1>
          <p>
            Encuesta para el diagnóstico de {survey.name}. Son unos 7 minutos. Contá las tareas que hacés todas las semanas, cuánto tiempo te llevan, dónde las hacés, cuánto te molestan y si se traban. No hay respuestas buenas ni malas: sirve
            para saber qué ordenar, simplificar o automatizar primero.
          </p>
        </div>
      </header>
      <div className="survey-body">{survey.open ? <SurveyForm token={token} company={survey.name} /> : <div className="card">La encuesta está cerrada. ¡Gracias igual!</div>}</div>
    </main>
  );
}

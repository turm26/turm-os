/** Proceso de fondo: manda a la IA las capturas pendientes. */
import { writeFile } from "node:fs/promises";
import { closeDb, getDb } from "@/db/client";
import { anthropicExtractorFromEnv } from "@/server/capture-ai";
import { processPendingCaptures } from "@/server/capture";
import { anthropicAnalyzerFromEnv, anthropicFollowupWriterFromEnv, processPendingFollowups, processPendingInterviews } from "@/server/diagnostic-ai";

const INTERVAL_MS = 15_000;
let stopping = false;

async function main() {
  const extractor = anthropicExtractorFromEnv();
  const analyzer = anthropicAnalyzerFromEnv();
  const followupWriter = anthropicFollowupWriterFromEnv();
  console.log(extractor ? "Worker listo: captura con IA activa." : "Worker listo, sin ANTHROPIC_API_KEY: las capturas esperan sin procesarse.");
  while (!stopping) {
    await writeFile("/tmp/worker-alive", String(Date.now())).catch(() => undefined);
    if (extractor) {
      try {
        await processPendingCaptures(extractor, getDb());
      } catch (error) {
        console.error("Fallo en la vuelta del worker:", (error as Error).message);
      }
    }
    if (analyzer) {
      try {
        await processPendingInterviews(analyzer, getDb());
        if (followupWriter) await processPendingFollowups(followupWriter, getDb());
      } catch (error) {
        console.error("Fallo en la vuelta del worker:", (error as Error).message);
      }
    }
    await new Promise((resolve) => setTimeout(resolve, INTERVAL_MS));
  }
}

for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => (stopping = true));
main().finally(closeDb);

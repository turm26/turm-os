import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { CAPTURE_MODEL, SYSTEM_PROMPT, buildUserPrompt, extractionSchema, type CaptureText, type ExtractionContext, type ExtractionOutput } from "@/domain/capture";

export interface ExtractionResult {
  output: ExtractionOutput;
  model: string;
  inputTokens: number;
  outputTokens: number;
}

/** Lo que pide tareas y decisiones a la IA. Las pruebas usan uno falso; producción, el de Anthropic. */
export type Extractor = (context: ExtractionContext, capture: CaptureText) => Promise<ExtractionResult>;

/** Sin ANTHROPIC_API_KEY no hay extractor: las capturas esperan sin procesarse. */
export function anthropicExtractorFromEnv(): Extractor | null {
  if (!process.env.ANTHROPIC_API_KEY) return null;
  const client = new Anthropic({ maxRetries: 2, timeout: 120_000 });
  const model = process.env.CAPTURE_MODEL || CAPTURE_MODEL;

  return async (context, capture) => {
    const response = await client.messages.parse({
      model,
      max_tokens: 8000,
      system: [{ type: "text", text: SYSTEM_PROMPT, cache_control: { type: "ephemeral" } }],
      messages: [{ role: "user", content: buildUserPrompt(context, capture) }],
      output_config: { effort: "low", format: zodOutputFormat(extractionSchema) },
    });
    if (response.stop_reason === "refusal") throw new Error("La IA rechazó procesar este texto");
    if (response.stop_reason === "max_tokens") throw new Error("La respuesta de la IA quedó cortada");
    if (!response.parsed_output) throw new Error("La IA no devolvió el formato esperado");
    return {
      output: response.parsed_output,
      model: response.model,
      inputTokens: response.usage.input_tokens + (response.usage.cache_read_input_tokens ?? 0) + (response.usage.cache_creation_input_tokens ?? 0),
      outputTokens: response.usage.output_tokens,
    };
  };
}

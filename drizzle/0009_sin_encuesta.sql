ALTER TABLE "diagnostics" ADD COLUMN "survey_enabled" boolean DEFAULT false NOT NULL;--> statement-breakpoint
-- Los diagnósticos existentes (Turm) pasan a no usar encuesta: se cierra el enlace.
UPDATE "diagnostics" SET "survey_open" = false;

ALTER TABLE "survey_responses" ADD COLUMN "source" text DEFAULT 'encuesta' NOT NULL;--> statement-breakpoint
ALTER TABLE "written_interviews" ADD COLUMN "tasks" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "written_interviews" ADD COLUMN "response_id" uuid;--> statement-breakpoint
ALTER TABLE "written_interviews" ADD CONSTRAINT "written_interviews_response_id_survey_responses_id_fk" FOREIGN KEY ("response_id") REFERENCES "public"."survey_responses"("id") ON DELETE set null ON UPDATE no action;
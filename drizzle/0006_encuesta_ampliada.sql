ALTER TABLE "survey_responses" ADD COLUMN "only_me" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "survey_tasks" ADD COLUMN "tool" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "survey_tasks" ADD COLUMN "friction" boolean DEFAULT false NOT NULL;
CREATE TYPE "public"."case_state" AS ENUM('candidate', 'pilot', 'quick_win', 'discarded');--> statement-breakpoint
CREATE TYPE "public"."diagnostic_lens" AS ENUM('tiempo', 'calidad', 'velocidad', 'crecimiento', 'riesgo');--> statement-breakpoint
CREATE TYPE "public"."diagnostic_solution" AS ENUM('eliminar', 'simplificar', 'estandarizar', 'automatizar', 'ia', 'agente');--> statement-breakpoint
CREATE TYPE "public"."finding_state" AS ENUM('proposed', 'accepted', 'discarded');--> statement-breakpoint
CREATE TABLE "diagnostic_cases" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"diagnostic_id" uuid NOT NULL,
	"title" text NOT NULL,
	"process" text DEFAULT '' NOT NULL,
	"solution" "diagnostic_solution" DEFAULT 'simplificar' NOT NULL,
	"state" "case_state" DEFAULT 'candidate' NOT NULL,
	"hours_per_week" double precision DEFAULT 0 NOT NULL,
	"people" integer DEFAULT 1 NOT NULL,
	"cost_hour" double precision,
	"freed_pct" integer DEFAULT 50 NOT NULL,
	"adoption_pct" integer DEFAULT 70 NOT NULL,
	"tools_monthly" double precision DEFAULT 0 NOT NULL,
	"maintenance_hours" double precision DEFAULT 0 NOT NULL,
	"implementation_cost" double precision DEFAULT 0 NOT NULL,
	"quality" integer DEFAULT 0 NOT NULL,
	"speed" integer DEFAULT 0 NOT NULL,
	"growth" integer DEFAULT 0 NOT NULL,
	"key_person" integer DEFAULT 0 NOT NULL,
	"annoyance" integer DEFAULT 3 NOT NULL,
	"feasibility" integer DEFAULT 3 NOT NULL,
	"reuse" integer DEFAULT 3 NOT NULL,
	"risk" integer DEFAULT 2 NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "diagnostics" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"client_id" uuid,
	"survey_token" text NOT NULL,
	"survey_open" boolean DEFAULT false NOT NULL,
	"cost_hour" double precision DEFAULT 0 NOT NULL,
	"weeks_per_year" integer DEFAULT 46 NOT NULL,
	"maturity_start" jsonb,
	"maturity_end" jsonb,
	"notes" text DEFAULT '' NOT NULL,
	"closed_at" timestamp with time zone,
	"created_by_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "diagnostics_name_unique" UNIQUE("name"),
	CONSTRAINT "diagnostics_survey_token_unique" UNIQUE("survey_token")
);
--> statement-breakpoint
CREATE TABLE "findings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"diagnostic_id" uuid NOT NULL,
	"interview_id" uuid,
	"case_id" uuid,
	"process" text NOT NULL,
	"step" text DEFAULT '' NOT NULL,
	"problem" text NOT NULL,
	"lens" "diagnostic_lens" NOT NULL,
	"evidence" text DEFAULT '' NOT NULL,
	"quote" text DEFAULT '' NOT NULL,
	"key_person" boolean DEFAULT false NOT NULL,
	"data_source" text DEFAULT '' NOT NULL,
	"solution" "diagnostic_solution" NOT NULL,
	"state" "finding_state" DEFAULT 'proposed' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "interviews" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"diagnostic_id" uuid NOT NULL,
	"person" text NOT NULL,
	"role" text DEFAULT '' NOT NULL,
	"interview_date" date NOT NULL,
	"transcript" text NOT NULL,
	"state" "capture_state" DEFAULT 'pending' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone DEFAULT now() NOT NULL,
	"error" text,
	"model" text,
	"input_tokens" integer DEFAULT 0 NOT NULL,
	"output_tokens" integer DEFAULT 0 NOT NULL,
	"processed_at" timestamp with time zone,
	"created_by_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "survey_responses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"diagnostic_id" uuid NOT NULL,
	"person" text NOT NULL,
	"role" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "survey_tasks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"response_id" uuid NOT NULL,
	"diagnostic_id" uuid NOT NULL,
	"task" text NOT NULL,
	"hours_per_week" double precision NOT NULL,
	"annoyance" integer NOT NULL
);
--> statement-breakpoint
ALTER TABLE "diagnostic_cases" ADD CONSTRAINT "diagnostic_cases_diagnostic_id_diagnostics_id_fk" FOREIGN KEY ("diagnostic_id") REFERENCES "public"."diagnostics"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "diagnostics" ADD CONSTRAINT "diagnostics_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "diagnostics" ADD CONSTRAINT "diagnostics_created_by_id_users_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "findings" ADD CONSTRAINT "findings_diagnostic_id_diagnostics_id_fk" FOREIGN KEY ("diagnostic_id") REFERENCES "public"."diagnostics"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "findings" ADD CONSTRAINT "findings_interview_id_interviews_id_fk" FOREIGN KEY ("interview_id") REFERENCES "public"."interviews"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "findings" ADD CONSTRAINT "findings_case_id_diagnostic_cases_id_fk" FOREIGN KEY ("case_id") REFERENCES "public"."diagnostic_cases"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "interviews" ADD CONSTRAINT "interviews_diagnostic_id_diagnostics_id_fk" FOREIGN KEY ("diagnostic_id") REFERENCES "public"."diagnostics"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "interviews" ADD CONSTRAINT "interviews_created_by_id_users_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "survey_responses" ADD CONSTRAINT "survey_responses_diagnostic_id_diagnostics_id_fk" FOREIGN KEY ("diagnostic_id") REFERENCES "public"."diagnostics"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "survey_tasks" ADD CONSTRAINT "survey_tasks_response_id_survey_responses_id_fk" FOREIGN KEY ("response_id") REFERENCES "public"."survey_responses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "survey_tasks" ADD CONSTRAINT "survey_tasks_diagnostic_id_diagnostics_id_fk" FOREIGN KEY ("diagnostic_id") REFERENCES "public"."diagnostics"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "diagnostic_cases_diag_idx" ON "diagnostic_cases" USING btree ("diagnostic_id");--> statement-breakpoint
CREATE INDEX "findings_diag_idx" ON "findings" USING btree ("diagnostic_id","state");--> statement-breakpoint
CREATE INDEX "interviews_diag_idx" ON "interviews" USING btree ("diagnostic_id");--> statement-breakpoint
CREATE INDEX "interviews_queue_idx" ON "interviews" USING btree ("state","next_attempt_at");--> statement-breakpoint
CREATE INDEX "survey_responses_diag_idx" ON "survey_responses" USING btree ("diagnostic_id");--> statement-breakpoint
CREATE INDEX "survey_tasks_diag_idx" ON "survey_tasks" USING btree ("diagnostic_id");
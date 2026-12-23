CREATE TYPE "public"."tablero_state" AS ENUM('queued', 'sent', 'failed');--> statement-breakpoint
ALTER TABLE "capture_items" ADD COLUMN "tablero_state" "tablero_state";--> statement-breakpoint
ALTER TABLE "capture_items" ADD COLUMN "tablero_attempts" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "capture_items" ADD COLUMN "tablero_next_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "capture_items" ADD COLUMN "tablero_error" text;--> statement-breakpoint
ALTER TABLE "capture_items" ADD COLUMN "tablero_task" text;--> statement-breakpoint
ALTER TABLE "capture_items" ADD COLUMN "tablero_url" text;--> statement-breakpoint
CREATE INDEX "capture_items_tablero_queue_idx" ON "capture_items" USING btree ("tablero_next_at") WHERE "capture_items"."tablero_state" = 'queued';
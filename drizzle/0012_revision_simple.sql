ALTER TYPE "public"."capture_item_state" ADD VALUE 'done';--> statement-breakpoint
ALTER TABLE "capture_items" ADD COLUMN "resolved_quote" text;--> statement-breakpoint
ALTER TABLE "capture_items" ADD COLUMN "resolved_in_id" uuid;--> statement-breakpoint
ALTER TABLE "capture_items" ADD CONSTRAINT "capture_items_resolved_in_id_captures_id_fk" FOREIGN KEY ("resolved_in_id") REFERENCES "public"."captures"("id") ON DELETE set null ON UPDATE no action;
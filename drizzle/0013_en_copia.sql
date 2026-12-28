ALTER TYPE "public"."capture_item_state" ADD VALUE 'copied';--> statement-breakpoint
ALTER TABLE "captures" ADD COLUMN "copied" boolean DEFAULT false NOT NULL;
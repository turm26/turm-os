ALTER TABLE "brand_owners" DROP CONSTRAINT "brand_owners_brand_id_service_pk";--> statement-breakpoint
ALTER TABLE "brand_owners" ADD CONSTRAINT "brand_owners_brand_id_service_team_id_pk" PRIMARY KEY("brand_id","service","team_id");--> statement-breakpoint
ALTER TABLE "brand_owners" ADD COLUMN "position" integer DEFAULT 0 NOT NULL;
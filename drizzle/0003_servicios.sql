CREATE TABLE "services" (
	"key" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "services_name_unique" UNIQUE("name")
);
--> statement-breakpoint
-- Los servicios que antes eran una lista fija pasan a la tabla, con las mismas claves.
INSERT INTO "services" ("key", "name", "position") VALUES
	('google_ads', 'Google Ads', 1),
	('meta_ads', 'Meta Ads', 2),
	('seo', 'SEO', 3),
	('geo', 'GEO', 4),
	('email', 'Email marketing', 5),
	('social', 'Redes sociales', 6),
	('video_ai', 'Videos con IA', 7),
	('web', 'Web', 8),
	('other', 'Otro', 99);
--> statement-breakpoint
ALTER TABLE "brand_owners" ALTER COLUMN "service" SET DATA TYPE text USING "service"::text;--> statement-breakpoint
ALTER TABLE "capture_items" ALTER COLUMN "service" SET DATA TYPE text USING "service"::text;--> statement-breakpoint
ALTER TABLE "brand_owners" ADD CONSTRAINT "brand_owners_service_services_key_fk" FOREIGN KEY ("service") REFERENCES "public"."services"("key") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "capture_items" ADD CONSTRAINT "capture_items_service_services_key_fk" FOREIGN KEY ("service") REFERENCES "public"."services"("key") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
DROP TYPE "public"."service";
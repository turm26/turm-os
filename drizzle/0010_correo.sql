CREATE TABLE "mail_accounts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"email" text NOT NULL,
	"refresh_token_enc" text NOT NULL,
	"needs_reconnect" boolean DEFAULT false NOT NULL,
	"last_error" text,
	"connected_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_sync_at" timestamp with time zone,
	"next_sync_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mail_accounts_email_unique" UNIQUE("email")
);
--> statement-breakpoint
CREATE TABLE "mail_seen" (
	"account_id" uuid NOT NULL,
	"message_id" text NOT NULL,
	"seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mail_seen_account_id_message_id_pk" PRIMARY KEY("account_id","message_id")
);
--> statement-breakpoint
ALTER TABLE "captures" ADD COLUMN "mailbox" text;--> statement-breakpoint
ALTER TABLE "captures" ADD COLUMN "thread_key" text;--> statement-breakpoint
ALTER TABLE "captures" ADD COLUMN "source_url" text;--> statement-breakpoint
ALTER TABLE "captures" ADD COLUMN "received_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "mail_accounts" ADD CONSTRAINT "mail_accounts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_seen" ADD CONSTRAINT "mail_seen_account_id_mail_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."mail_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "mail_accounts_user_idx" ON "mail_accounts" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "captures_thread_idx" ON "captures" USING btree ("thread_key");
ALTER TABLE "webhook" ADD COLUMN "format" text DEFAULT 'json' NOT NULL;--> statement-breakpoint
ALTER TABLE "webhook" ADD COLUMN "include_private" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "webhook" ADD CONSTRAINT "webhook_format_check" CHECK ("webhook"."format" in ('json', 'slack', 'discord', 'teams'));
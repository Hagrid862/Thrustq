ALTER TABLE "webhook" ADD COLUMN "change_seq" bigint;--> statement-breakpoint
ALTER TABLE "webhook" ADD COLUMN "consecutive_failures" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "webhook" ADD CONSTRAINT "webhook_change_seq_check" CHECK ("webhook"."change_seq" is null or "webhook"."change_seq" >= 0);--> statement-breakpoint
ALTER TABLE "webhook" ADD CONSTRAINT "webhook_consecutive_failures_check" CHECK ("webhook"."consecutive_failures" >= 0);
ALTER TABLE "notification" ADD COLUMN "archived_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "page_notification" ADD COLUMN "archived_at" timestamp with time zone;
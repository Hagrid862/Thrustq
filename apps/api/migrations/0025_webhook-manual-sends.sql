ALTER TABLE "webhook_delivery" DROP CONSTRAINT "webhook_delivery_event_type_check";--> statement-breakpoint
ALTER TABLE "webhook_delivery" ADD COLUMN "origin" text DEFAULT 'schedule' NOT NULL;--> statement-breakpoint
ALTER TABLE "webhook_delivery" ADD COLUMN "attempted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "webhook_delivery" ADD CONSTRAINT "webhook_delivery_origin_check" CHECK ("webhook_delivery"."origin" in ('schedule', 'redeliver', 'ping'));--> statement-breakpoint
ALTER TABLE "webhook_delivery" ADD CONSTRAINT "webhook_delivery_event_type_check" CHECK ("webhook_delivery"."event_type" in ('issue.created', 'issue.updated', 'issue.moved', 'comment.created', 'comment.updated', 'comment.deleted', 'ping'));
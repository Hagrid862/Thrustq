CREATE TABLE "webhook" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"created_by" uuid NOT NULL,
	"url" text NOT NULL,
	"events" text[] NOT NULL,
	"team_id" uuid,
	"secret_encrypted" "bytea" NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"disabled_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "webhook_url_check" CHECK (char_length("webhook"."url") between 1 and 2048),
	CONSTRAINT "webhook_events_check" CHECK (cardinality("webhook"."events") between 1 and 6
        and "webhook"."events" <@ array['issue.created', 'issue.updated', 'issue.moved', 'comment.created', 'comment.updated', 'comment.deleted']::text[]),
	CONSTRAINT "webhook_secret_encrypted_check" CHECK (octet_length("webhook"."secret_encrypted") > 0),
	CONSTRAINT "webhook_disabled_reason_check" CHECK ("webhook"."disabled_reason" is null or (not "webhook"."enabled" and char_length("webhook"."disabled_reason") <= 500))
);
--> statement-breakpoint
CREATE TABLE "webhook_delivery" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"webhook_id" uuid NOT NULL,
	"event_id" uuid NOT NULL,
	"event_type" text NOT NULL,
	"attempt" integer NOT NULL,
	"status_code" integer,
	"error" text,
	"duration_ms" integer,
	"next_attempt_at" timestamp with time zone,
	"delivered_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "webhook_delivery_webhook_id_event_id_attempt_unique" UNIQUE("webhook_id","event_id","attempt"),
	CONSTRAINT "webhook_delivery_event_type_check" CHECK ("webhook_delivery"."event_type" in ('issue.created', 'issue.updated', 'issue.moved', 'comment.created', 'comment.updated', 'comment.deleted')),
	CONSTRAINT "webhook_delivery_attempt_check" CHECK ("webhook_delivery"."attempt" >= 1),
	CONSTRAINT "webhook_delivery_status_code_check" CHECK ("webhook_delivery"."status_code" is null or "webhook_delivery"."status_code" between 100 and 599),
	CONSTRAINT "webhook_delivery_duration_ms_check" CHECK ("webhook_delivery"."duration_ms" is null or "webhook_delivery"."duration_ms" >= 0)
);
--> statement-breakpoint
ALTER TABLE "webhook" ADD CONSTRAINT "webhook_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "webhook" ADD CONSTRAINT "webhook_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "webhook" ADD CONSTRAINT "webhook_team_fk" FOREIGN KEY ("team_id","workspace_id") REFERENCES "public"."team"("id","workspace_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "webhook_delivery" ADD CONSTRAINT "webhook_delivery_webhook_id_webhook_id_fk" FOREIGN KEY ("webhook_id") REFERENCES "public"."webhook"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "webhook_workspace_id_created_at_idx" ON "webhook" USING btree ("workspace_id","created_at");--> statement-breakpoint
CREATE INDEX "webhook_delivery_webhook_id_created_at_idx" ON "webhook_delivery" USING btree ("webhook_id","created_at");--> statement-breakpoint
CREATE INDEX "webhook_delivery_next_attempt_at_idx" ON "webhook_delivery" USING btree ("next_attempt_at") WHERE "webhook_delivery"."next_attempt_at" is not null and "webhook_delivery"."delivered_at" is null;
CREATE TABLE "cycle" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"team_id" uuid NOT NULL,
	"number" integer NOT NULL,
	"name" text,
	"starts_on" date NOT NULL,
	"ends_on" date NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cycle_team_id_number_unique" UNIQUE("team_id","number"),
	CONSTRAINT "cycle_name_check" CHECK (char_length(btrim("cycle"."name", E' \t\n\r')) between 1 and 80),
	CONSTRAINT "cycle_dates_check" CHECK ("cycle"."ends_on" >= "cycle"."starts_on")
);
--> statement-breakpoint
ALTER TABLE "change" DROP CONSTRAINT "change_entity_check";--> statement-breakpoint
ALTER TABLE "issue" ADD COLUMN "cycle_id" uuid;--> statement-breakpoint
ALTER TABLE "team" ADD COLUMN "cycles_enabled" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "team" ADD COLUMN "cycle_length_weeks" smallint DEFAULT 2 NOT NULL;--> statement-breakpoint
ALTER TABLE "team" ADD COLUMN "cycle_start_weekday" smallint DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "team" ADD COLUMN "cycle_settings_by" uuid;--> statement-breakpoint
ALTER TABLE "cycle" ADD CONSTRAINT "cycle_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cycle" ADD CONSTRAINT "cycle_team_fk" FOREIGN KEY ("team_id","workspace_id") REFERENCES "public"."team"("id","workspace_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "cycle_team_id_starts_on_idx" ON "cycle" USING btree ("team_id","starts_on");--> statement-breakpoint
ALTER TABLE "issue" ADD CONSTRAINT "issue_cycle_id_cycle_id_fk" FOREIGN KEY ("cycle_id") REFERENCES "public"."cycle"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team" ADD CONSTRAINT "team_cycle_settings_by_user_id_fk" FOREIGN KEY ("cycle_settings_by") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "issue_cycle_id_idx" ON "issue" USING btree ("cycle_id") WHERE "issue"."cycle_id" is not null;--> statement-breakpoint
ALTER TABLE "change" ADD CONSTRAINT "change_entity_check" CHECK ("change"."entity" in ('workspace', 'user', 'workspace_member', 'label', 'team', 'team_member', 'cycle', 'project', 'project_member', 'issue', 'issue_alias', 'issue_label', 'comment', 'activity_event', 'activity_event_ref', 'assignment_marker', 'saved_view'));--> statement-breakpoint
ALTER TABLE "team" ADD CONSTRAINT "team_cycle_length_weeks_check" CHECK ("team"."cycle_length_weeks" between 1 and 4);--> statement-breakpoint
ALTER TABLE "team" ADD CONSTRAINT "team_cycle_start_weekday_check" CHECK ("team"."cycle_start_weekday" between 0 and 6);
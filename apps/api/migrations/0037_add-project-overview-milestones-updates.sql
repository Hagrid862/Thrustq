CREATE TABLE "milestone" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"name" text NOT NULL,
	"target_date" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "milestone_id_project_id_unique" UNIQUE("id","project_id"),
	CONSTRAINT "milestone_name_check" CHECK (char_length(btrim("milestone"."name", E' \t\n\r')) between 1 and 80)
);
--> statement-breakpoint
CREATE TABLE "project_update" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"author_id" uuid NOT NULL,
	"health" text NOT NULL,
	"body" text NOT NULL,
	"edited_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "project_update_health_check" CHECK ("project_update"."health" in ('on_track', 'at_risk', 'off_track')),
	CONSTRAINT "project_update_body_check" CHECK (char_length("project_update"."body") between 1 and 100000)
);
--> statement-breakpoint
ALTER TABLE "activity_event" DROP CONSTRAINT "activity_event_kind_check";--> statement-breakpoint
ALTER TABLE "change" DROP CONSTRAINT "change_entity_check";--> statement-breakpoint
ALTER TABLE "issue" ADD COLUMN "milestone_id" uuid;--> statement-breakpoint
ALTER TABLE "project" ADD COLUMN "description" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "project" ADD COLUMN "icon" text;--> statement-breakpoint
ALTER TABLE "project" ADD COLUMN "color" text;--> statement-breakpoint
ALTER TABLE "project" ADD COLUMN "status" text DEFAULT 'backlog' NOT NULL;--> statement-breakpoint
ALTER TABLE "project" ADD COLUMN "priority" text DEFAULT 'none' NOT NULL;--> statement-breakpoint
ALTER TABLE "project" ADD COLUMN "lead_id" uuid;--> statement-breakpoint
ALTER TABLE "project" ADD COLUMN "start_date" date;--> statement-breakpoint
ALTER TABLE "project" ADD COLUMN "target_date" date;--> statement-breakpoint
ALTER TABLE "milestone" ADD CONSTRAINT "milestone_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "milestone" ADD CONSTRAINT "milestone_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_update" ADD CONSTRAINT "project_update_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_update" ADD CONSTRAINT "project_update_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_update" ADD CONSTRAINT "project_update_author_id_user_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "milestone_project_id_idx" ON "milestone" USING btree ("project_id");--> statement-breakpoint
CREATE INDEX "project_update_project_id_idx" ON "project_update" USING btree ("project_id");--> statement-breakpoint
ALTER TABLE "issue" ADD CONSTRAINT "issue_milestone_fk" FOREIGN KEY ("milestone_id","project_id") REFERENCES "public"."milestone"("id","project_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project" ADD CONSTRAINT "project_lead_id_user_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "issue_milestone_id_idx" ON "issue" USING btree ("milestone_id") WHERE "issue"."milestone_id" is not null;--> statement-breakpoint
ALTER TABLE "activity_event" ADD CONSTRAINT "activity_event_kind_check" CHECK ("activity_event"."kind" in ('issue_created', 'title_changed', 'description_changed', 'status_changed', 'priority_changed', 'assignee_changed', 'label_added', 'label_removed', 'due_date_changed', 'parent_changed', 'cycle_changed', 'cycle_rollover', 'moved', 'comment_created', 'comment_edited', 'comment_deleted', 'relation_added', 'relation_removed', 'milestone_changed'));--> statement-breakpoint
ALTER TABLE "change" ADD CONSTRAINT "change_entity_check" CHECK ("change"."entity" in ('workspace', 'user', 'workspace_member', 'label', 'team', 'team_member', 'cycle', 'project', 'project_member', 'milestone', 'project_update', 'issue', 'issue_alias', 'issue_label', 'issue_relation', 'comment', 'activity_event', 'activity_event_ref', 'assignment_marker', 'saved_view', 'notification', 'issue_subscription', 'notification_preference', 'group_collapse'));--> statement-breakpoint
ALTER TABLE "project" ADD CONSTRAINT "project_description_check" CHECK (char_length("project"."description") <= 100000);--> statement-breakpoint
ALTER TABLE "project" ADD CONSTRAINT "project_icon_check" CHECK ("project"."icon" in ('folder', 'rocket', 'target', 'flag', 'star', 'bolt', 'bulb', 'bug', 'code', 'database', 'globe', 'device-mobile', 'shield', 'tool', 'chart-bar', 'users'));--> statement-breakpoint
ALTER TABLE "project" ADD CONSTRAINT "project_color_check" CHECK ("project"."color" in ('red', 'blue', 'purple', 'orange', 'green'));--> statement-breakpoint
ALTER TABLE "project" ADD CONSTRAINT "project_status_check" CHECK ("project"."status" in ('backlog', 'planned', 'in_progress', 'paused', 'completed', 'canceled'));--> statement-breakpoint
ALTER TABLE "project" ADD CONSTRAINT "project_priority_check" CHECK ("project"."priority" in ('urgent', 'high', 'medium', 'low', 'none'));--> statement-breakpoint
ALTER TABLE "project" ADD CONSTRAINT "project_dates_check" CHECK ("project"."target_date" >= "project"."start_date");
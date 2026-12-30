CREATE TABLE "initiative" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"icon" text,
	"color" text,
	"status" text DEFAULT 'planned' NOT NULL,
	"owner_id" uuid,
	"creator_id" uuid NOT NULL,
	"target_date" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "initiative_id_workspace_id_unique" UNIQUE("id","workspace_id"),
	CONSTRAINT "initiative_name_check" CHECK (char_length(btrim("initiative"."name", E' \t\n\r')) between 1 and 80),
	CONSTRAINT "initiative_description_check" CHECK (char_length("initiative"."description") <= 100000),
	CONSTRAINT "initiative_icon_check" CHECK ("initiative"."icon" in ('folder', 'rocket', 'target', 'flag', 'star', 'bolt', 'bulb', 'bug', 'code', 'database', 'globe', 'device-mobile', 'shield', 'tool', 'chart-bar', 'users')),
	CONSTRAINT "initiative_color_check" CHECK ("initiative"."color" in ('red', 'blue', 'purple', 'orange', 'green')),
	CONSTRAINT "initiative_status_check" CHECK ("initiative"."status" in ('planned', 'active', 'completed'))
);
--> statement-breakpoint
CREATE TABLE "initiative_project" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"initiative_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "initiative_project_initiative_id_project_id_unique" UNIQUE("initiative_id","project_id")
);
--> statement-breakpoint
CREATE TABLE "initiative_update" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"initiative_id" uuid NOT NULL,
	"author_id" uuid NOT NULL,
	"health" text NOT NULL,
	"body" text NOT NULL,
	"edited_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "initiative_update_health_check" CHECK ("initiative_update"."health" in ('on_track', 'at_risk', 'off_track')),
	CONSTRAINT "initiative_update_body_check" CHECK (char_length("initiative_update"."body") between 1 and 100000)
);
--> statement-breakpoint
ALTER TABLE "change" DROP CONSTRAINT "change_entity_check";--> statement-breakpoint
ALTER TABLE "initiative" ADD CONSTRAINT "initiative_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "initiative" ADD CONSTRAINT "initiative_owner_id_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "initiative" ADD CONSTRAINT "initiative_creator_id_user_id_fk" FOREIGN KEY ("creator_id") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "initiative_project" ADD CONSTRAINT "initiative_project_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "initiative_project" ADD CONSTRAINT "initiative_project_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "initiative_project" ADD CONSTRAINT "initiative_project_initiative_fk" FOREIGN KEY ("initiative_id","workspace_id") REFERENCES "public"."initiative"("id","workspace_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "initiative_update" ADD CONSTRAINT "initiative_update_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "initiative_update" ADD CONSTRAINT "initiative_update_author_id_user_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "initiative_update" ADD CONSTRAINT "initiative_update_initiative_fk" FOREIGN KEY ("initiative_id","workspace_id") REFERENCES "public"."initiative"("id","workspace_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "initiative_workspace_id_idx" ON "initiative" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "initiative_project_project_id_idx" ON "initiative_project" USING btree ("project_id");--> statement-breakpoint
CREATE INDEX "initiative_update_initiative_id_idx" ON "initiative_update" USING btree ("initiative_id");--> statement-breakpoint
ALTER TABLE "change" ADD CONSTRAINT "change_entity_check" CHECK ("change"."entity" in ('workspace', 'user', 'workspace_member', 'label', 'team', 'team_member', 'team_status', 'cycle', 'project', 'project_member', 'milestone', 'project_update', 'initiative', 'initiative_project', 'initiative_update', 'issue', 'issue_alias', 'issue_label', 'issue_relation', 'comment', 'reaction', 'activity_event', 'activity_event_ref', 'assignment_marker', 'saved_view', 'notification', 'issue_reminder', 'issue_subscription', 'notification_preference', 'group_collapse', 'favorite', 'issue_git_link', 'git_settings', 'issue_template'));
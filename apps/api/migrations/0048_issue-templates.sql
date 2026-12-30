CREATE TABLE "issue_template" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"team_id" uuid,
	"name" text NOT NULL,
	"title" text NOT NULL,
	"description" text NOT NULL,
	"status" text,
	"priority" text,
	"assignee_id" uuid,
	"label_ids" uuid[] NOT NULL,
	"project_id" uuid,
	"due_in_days" integer,
	"estimate" smallint,
	"sub_issues" jsonb NOT NULL,
	"repeat_unit" text,
	"repeat_every" integer,
	"repeat_from" date,
	"repeat_next" date,
	"repeat_last" date,
	"repeat_by" uuid,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "issue_template_name_check" CHECK (char_length(btrim("issue_template"."name", E' \t\n\r')) between 1 and 80),
	CONSTRAINT "issue_template_title_check" CHECK (char_length("issue_template"."title") <= 255),
	CONSTRAINT "issue_template_description_check" CHECK (char_length("issue_template"."description") <= 100000),
	CONSTRAINT "issue_template_status_check" CHECK ("issue_template"."status" in ('backlog', 'todo', 'in_progress', 'in_review', 'done', 'canceled')),
	CONSTRAINT "issue_template_priority_check" CHECK ("issue_template"."priority" in ('urgent', 'high', 'medium', 'low', 'none')),
	CONSTRAINT "issue_template_due_in_days_check" CHECK ("issue_template"."due_in_days" between 0 and 365),
	CONSTRAINT "issue_template_estimate_check" CHECK ("issue_template"."estimate" between 1 and 100),
	CONSTRAINT "issue_template_sub_issues_check" CHECK (jsonb_typeof("issue_template"."sub_issues") = 'array' and jsonb_array_length("issue_template"."sub_issues") <= 20),
	CONSTRAINT "issue_template_project_check" CHECK ("issue_template"."project_id" is null or "issue_template"."team_id" is not null),
	CONSTRAINT "issue_template_repeat_unit_check" CHECK ("issue_template"."repeat_unit" in ('day', 'week', 'month', 'year')),
	CONSTRAINT "issue_template_repeat_every_check" CHECK ("issue_template"."repeat_every" between 1 and 99),
	CONSTRAINT "issue_template_repeat_check" CHECK (num_nonnulls("issue_template"."repeat_unit", "issue_template"."repeat_every", "issue_template"."repeat_from", "issue_template"."repeat_next", "issue_template"."repeat_by") in (0, 5)
        and ("issue_template"."repeat_unit" is null or "issue_template"."project_id" is not null))
);
--> statement-breakpoint
ALTER TABLE "change" DROP CONSTRAINT "change_entity_check";--> statement-breakpoint
ALTER TABLE "issue_template" ADD CONSTRAINT "issue_template_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "issue_template" ADD CONSTRAINT "issue_template_team_id_team_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."team"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "issue_template" ADD CONSTRAINT "issue_template_assignee_id_user_id_fk" FOREIGN KEY ("assignee_id") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "issue_template" ADD CONSTRAINT "issue_template_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "issue_template" ADD CONSTRAINT "issue_template_repeat_by_user_id_fk" FOREIGN KEY ("repeat_by") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "issue_template" ADD CONSTRAINT "issue_template_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "issue_template_workspace_id_idx" ON "issue_template" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "issue_template_repeat_next_idx" ON "issue_template" USING btree ("repeat_next") WHERE "issue_template"."repeat_next" is not null;--> statement-breakpoint
ALTER TABLE "change" ADD CONSTRAINT "change_entity_check" CHECK ("change"."entity" in ('workspace', 'user', 'workspace_member', 'label', 'team', 'team_member', 'cycle', 'project', 'project_member', 'milestone', 'project_update', 'issue', 'issue_alias', 'issue_label', 'issue_relation', 'comment', 'reaction', 'activity_event', 'activity_event_ref', 'assignment_marker', 'saved_view', 'notification', 'issue_subscription', 'notification_preference', 'group_collapse', 'favorite', 'issue_git_link', 'git_settings', 'issue_template'));
CREATE TABLE "due_notice" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"user_id" uuid NOT NULL,
	"issue_id" uuid NOT NULL,
	"due_date" date NOT NULL,
	"kind" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "due_notice_issue_id_user_id_due_date_kind_unique" UNIQUE("issue_id","user_id","due_date","kind"),
	CONSTRAINT "due_notice_kind_check" CHECK ("due_notice"."kind" in ('soon', 'overdue'))
);
--> statement-breakpoint
CREATE TABLE "issue_reminder" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"issue_id" uuid NOT NULL,
	"remind_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "issue_reminder_user_id_issue_id_unique" UNIQUE("user_id","issue_id")
);
--> statement-breakpoint
ALTER TABLE "change" DROP CONSTRAINT "change_entity_check";--> statement-breakpoint
ALTER TABLE "notification" DROP CONSTRAINT "notification_type_check";--> statement-breakpoint
ALTER TABLE "notification_preference" DROP CONSTRAINT "notification_preference_type_check";--> statement-breakpoint
ALTER TABLE "notification" ADD COLUMN "snoozed_until" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "due_notice" ADD CONSTRAINT "due_notice_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "due_notice" ADD CONSTRAINT "due_notice_issue_id_issue_id_fk" FOREIGN KEY ("issue_id") REFERENCES "public"."issue"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "issue_reminder" ADD CONSTRAINT "issue_reminder_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "issue_reminder" ADD CONSTRAINT "issue_reminder_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "issue_reminder" ADD CONSTRAINT "issue_reminder_issue_id_issue_id_fk" FOREIGN KEY ("issue_id") REFERENCES "public"."issue"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "due_notice_created_at_idx" ON "due_notice" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "issue_reminder_issue_id_idx" ON "issue_reminder" USING btree ("issue_id");--> statement-breakpoint
CREATE INDEX "issue_reminder_remind_at_idx" ON "issue_reminder" USING btree ("remind_at");--> statement-breakpoint
ALTER TABLE "change" ADD CONSTRAINT "change_entity_check" CHECK ("change"."entity" in ('workspace', 'user', 'workspace_member', 'label', 'team', 'team_member', 'cycle', 'project', 'project_member', 'milestone', 'project_update', 'issue', 'issue_alias', 'issue_label', 'issue_relation', 'comment', 'reaction', 'activity_event', 'activity_event_ref', 'assignment_marker', 'saved_view', 'notification', 'issue_reminder', 'issue_subscription', 'notification_preference', 'group_collapse', 'favorite', 'issue_git_link', 'git_settings', 'issue_template'));--> statement-breakpoint
ALTER TABLE "notification" ADD CONSTRAINT "notification_type_check" CHECK ("notification"."type" in ('assigned', 'mentioned', 'commented', 'status_changed', 'reacted', 'reminder', 'due_soon'));--> statement-breakpoint
ALTER TABLE "notification_preference" ADD CONSTRAINT "notification_preference_type_check" CHECK ("notification_preference"."type" in ('assigned', 'mentioned', 'commented', 'status_changed', 'reacted', 'reminder', 'due_soon'));
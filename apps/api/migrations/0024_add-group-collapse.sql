CREATE TABLE "group_collapse" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"status" text NOT NULL,
	"collapsed" boolean NOT NULL,
	CONSTRAINT "group_collapse_user_id_workspace_id_status_unique" UNIQUE("user_id","workspace_id","status"),
	CONSTRAINT "group_collapse_status_check" CHECK ("group_collapse"."status" in ('backlog', 'todo', 'in_progress', 'in_review', 'done', 'canceled'))
);
--> statement-breakpoint
ALTER TABLE "change" DROP CONSTRAINT "change_entity_check";--> statement-breakpoint
ALTER TABLE "group_collapse" ADD CONSTRAINT "group_collapse_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_collapse" ADD CONSTRAINT "group_collapse_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "change" ADD CONSTRAINT "change_entity_check" CHECK ("change"."entity" in ('workspace', 'user', 'workspace_member', 'label', 'team', 'team_member', 'cycle', 'project', 'project_member', 'issue', 'issue_alias', 'issue_label', 'issue_relation', 'comment', 'activity_event', 'activity_event_ref', 'assignment_marker', 'saved_view', 'notification', 'issue_subscription', 'notification_preference', 'group_collapse'));
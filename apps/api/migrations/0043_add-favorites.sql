CREATE TABLE "favorite" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"target_id" uuid NOT NULL,
	"position" integer NOT NULL,
	CONSTRAINT "favorite_user_id_workspace_id_kind_target_id_unique" UNIQUE("user_id","workspace_id","kind","target_id"),
	CONSTRAINT "favorite_kind_check" CHECK ("favorite"."kind" in ('issue', 'project', 'view', 'cycle'))
);
--> statement-breakpoint
ALTER TABLE "change" DROP CONSTRAINT "change_entity_check";--> statement-breakpoint
ALTER TABLE "favorite" ADD CONSTRAINT "favorite_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "favorite" ADD CONSTRAINT "favorite_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "change" ADD CONSTRAINT "change_entity_check" CHECK ("change"."entity" in ('workspace', 'user', 'workspace_member', 'label', 'team', 'team_member', 'cycle', 'project', 'project_member', 'milestone', 'project_update', 'issue', 'issue_alias', 'issue_label', 'issue_relation', 'comment', 'reaction', 'activity_event', 'activity_event_ref', 'assignment_marker', 'saved_view', 'notification', 'issue_subscription', 'notification_preference', 'group_collapse', 'favorite', 'issue_git_link', 'git_settings'));
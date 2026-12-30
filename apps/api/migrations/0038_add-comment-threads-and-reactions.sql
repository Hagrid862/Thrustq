CREATE TABLE "reaction" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"issue_id" uuid NOT NULL,
	"comment_id" uuid,
	"user_id" uuid NOT NULL,
	"emoji" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "reaction_emoji_check" CHECK (char_length("reaction"."emoji") between 1 and 32)
);
--> statement-breakpoint
ALTER TABLE "activity_event" DROP CONSTRAINT "activity_event_kind_check";--> statement-breakpoint
ALTER TABLE "change" DROP CONSTRAINT "change_entity_check";--> statement-breakpoint
ALTER TABLE "notification" DROP CONSTRAINT "notification_type_check";--> statement-breakpoint
ALTER TABLE "notification_preference" DROP CONSTRAINT "notification_preference_type_check";--> statement-breakpoint
ALTER TABLE "comment" ADD COLUMN "parent_id" uuid;--> statement-breakpoint
ALTER TABLE "comment" ADD COLUMN "resolved_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "comment" ADD COLUMN "resolved_by" uuid;--> statement-breakpoint
ALTER TABLE "reaction" ADD CONSTRAINT "reaction_issue_id_issue_id_fk" FOREIGN KEY ("issue_id") REFERENCES "public"."issue"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reaction" ADD CONSTRAINT "reaction_comment_id_comment_id_fk" FOREIGN KEY ("comment_id") REFERENCES "public"."comment"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reaction" ADD CONSTRAINT "reaction_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "reaction_issue_id_idx" ON "reaction" USING btree ("issue_id");--> statement-breakpoint
CREATE UNIQUE INDEX "reaction_comment_id_user_id_emoji_unique" ON "reaction" USING btree ("comment_id","user_id","emoji") WHERE "reaction"."comment_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "reaction_description_user_id_emoji_unique" ON "reaction" USING btree ("issue_id","user_id","emoji") WHERE "reaction"."comment_id" is null;--> statement-breakpoint
ALTER TABLE "comment" ADD CONSTRAINT "comment_resolved_by_user_id_fk" FOREIGN KEY ("resolved_by") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "activity_event" ADD CONSTRAINT "activity_event_kind_check" CHECK ("activity_event"."kind" in ('issue_created', 'title_changed', 'description_changed', 'status_changed', 'priority_changed', 'assignee_changed', 'label_added', 'label_removed', 'due_date_changed', 'parent_changed', 'cycle_changed', 'cycle_rollover', 'moved', 'comment_created', 'comment_edited', 'comment_deleted', 'comment_resolved', 'comment_unresolved', 'relation_added', 'relation_removed', 'milestone_changed'));--> statement-breakpoint
ALTER TABLE "change" ADD CONSTRAINT "change_entity_check" CHECK ("change"."entity" in ('workspace', 'user', 'workspace_member', 'label', 'team', 'team_member', 'cycle', 'project', 'project_member', 'milestone', 'project_update', 'issue', 'issue_alias', 'issue_label', 'issue_relation', 'comment', 'reaction', 'activity_event', 'activity_event_ref', 'assignment_marker', 'saved_view', 'notification', 'issue_subscription', 'notification_preference', 'group_collapse'));--> statement-breakpoint
ALTER TABLE "comment" ADD CONSTRAINT "comment_resolved_check" CHECK (("comment"."resolved_at" is null) = ("comment"."resolved_by" is null));--> statement-breakpoint
ALTER TABLE "comment" ADD CONSTRAINT "comment_resolved_root_check" CHECK ("comment"."resolved_at" is null or "comment"."parent_id" is null);--> statement-breakpoint
ALTER TABLE "notification" ADD CONSTRAINT "notification_type_check" CHECK ("notification"."type" in ('assigned', 'mentioned', 'commented', 'status_changed', 'reacted'));--> statement-breakpoint
ALTER TABLE "notification_preference" ADD CONSTRAINT "notification_preference_type_check" CHECK ("notification_preference"."type" in ('assigned', 'mentioned', 'commented', 'status_changed', 'reacted'));
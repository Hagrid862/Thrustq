ALTER TABLE "activity_event" DROP CONSTRAINT "activity_event_kind_check";--> statement-breakpoint
ALTER TABLE "issue" ADD COLUMN "archived_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "issue" ADD COLUMN "deleted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "issue" ADD COLUMN "deleted_by" uuid;--> statement-breakpoint
ALTER TABLE "issue" ADD COLUMN "detached_parent_id" uuid;--> statement-breakpoint
ALTER TABLE "team" ADD COLUMN "auto_close_months" smallint;--> statement-breakpoint
ALTER TABLE "team" ADD COLUMN "auto_archive_months" smallint;--> statement-breakpoint
ALTER TABLE "team" ADD COLUMN "lifecycle_settings_by" uuid;--> statement-breakpoint
ALTER TABLE "issue" ADD CONSTRAINT "issue_deleted_by_user_id_fk" FOREIGN KEY ("deleted_by") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team" ADD CONSTRAINT "team_lifecycle_settings_by_user_id_fk" FOREIGN KEY ("lifecycle_settings_by") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "issue_deleted_at_id_idx" ON "issue" USING btree ("deleted_at","id") WHERE "issue"."deleted_at" is not null;--> statement-breakpoint
CREATE INDEX "issue_detached_parent_id_idx" ON "issue" USING btree ("detached_parent_id") WHERE "issue"."detached_parent_id" is not null;--> statement-breakpoint
ALTER TABLE "activity_event" ADD CONSTRAINT "activity_event_kind_check" CHECK ("activity_event"."kind" in ('issue_created', 'title_changed', 'description_changed', 'status_changed', 'priority_changed', 'assignee_changed', 'label_added', 'label_removed', 'due_date_changed', 'parent_changed', 'cycle_changed', 'cycle_rollover', 'moved', 'comment_created', 'comment_edited', 'comment_deleted', 'comment_resolved', 'comment_unresolved', 'relation_added', 'relation_removed', 'milestone_changed', 'archived', 'unarchived', 'deleted', 'restored'));--> statement-breakpoint
ALTER TABLE "team" ADD CONSTRAINT "team_auto_close_months_check" CHECK ("team"."auto_close_months" in (1, 3, 6, 9, 12));--> statement-breakpoint
ALTER TABLE "team" ADD CONSTRAINT "team_auto_archive_months_check" CHECK ("team"."auto_archive_months" in (1, 3, 6, 9, 12));
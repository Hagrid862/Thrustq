CREATE TABLE "issue_relation" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"issue_id" uuid NOT NULL,
	"related_issue_id" uuid NOT NULL,
	"type" text NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "issue_relation_issue_id_related_issue_id_type_unique" UNIQUE("issue_id","related_issue_id","type"),
	CONSTRAINT "issue_relation_type_check" CHECK ("issue_relation"."type" in ('blocks', 'related', 'duplicate_of')),
	CONSTRAINT "issue_relation_distinct_check" CHECK ("issue_relation"."issue_id" <> "issue_relation"."related_issue_id"),
	CONSTRAINT "issue_relation_related_order_check" CHECK ("issue_relation"."type" <> 'related' or "issue_relation"."issue_id" < "issue_relation"."related_issue_id")
);
--> statement-breakpoint
ALTER TABLE "activity_event" DROP CONSTRAINT "activity_event_kind_check";--> statement-breakpoint
ALTER TABLE "activity_event_ref" DROP CONSTRAINT "activity_event_ref_side_check";--> statement-breakpoint
ALTER TABLE "change" DROP CONSTRAINT "change_entity_check";--> statement-breakpoint
ALTER TABLE "issue_relation" ADD CONSTRAINT "issue_relation_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "issue_relation" ADD CONSTRAINT "issue_relation_issue_id_issue_id_fk" FOREIGN KEY ("issue_id") REFERENCES "public"."issue"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "issue_relation" ADD CONSTRAINT "issue_relation_related_issue_id_issue_id_fk" FOREIGN KEY ("related_issue_id") REFERENCES "public"."issue"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "issue_relation" ADD CONSTRAINT "issue_relation_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "issue_relation_related_issue_id_idx" ON "issue_relation" USING btree ("related_issue_id");--> statement-breakpoint
ALTER TABLE "activity_event" ADD CONSTRAINT "activity_event_kind_check" CHECK ("activity_event"."kind" in ('issue_created', 'title_changed', 'description_changed', 'status_changed', 'priority_changed', 'assignee_changed', 'label_added', 'label_removed', 'due_date_changed', 'parent_changed', 'moved', 'comment_created', 'comment_edited', 'comment_deleted', 'relation_added', 'relation_removed'));--> statement-breakpoint
ALTER TABLE "activity_event_ref" ADD CONSTRAINT "activity_event_ref_side_check" CHECK ("activity_event_ref"."side" in ('from', 'to', 'other'));--> statement-breakpoint
ALTER TABLE "change" ADD CONSTRAINT "change_entity_check" CHECK ("change"."entity" in ('workspace', 'user', 'workspace_member', 'label', 'team', 'team_member', 'cycle', 'project', 'project_member', 'issue', 'issue_alias', 'issue_label', 'issue_relation', 'comment', 'activity_event', 'activity_event_ref', 'assignment_marker', 'saved_view'));
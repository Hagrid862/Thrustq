CREATE TABLE "project_update_comment" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"project_update_id" uuid NOT NULL,
	"author_id" uuid NOT NULL,
	"body" text NOT NULL,
	"edited_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "project_update_comment_body_check" CHECK (char_length("project_update_comment"."body") between 1 and 100000)
);
--> statement-breakpoint
CREATE TABLE "project_update_reaction" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"project_update_id" uuid NOT NULL,
	"comment_id" uuid,
	"user_id" uuid NOT NULL,
	"emoji" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "project_update_reaction_emoji_check" CHECK (char_length("project_update_reaction"."emoji") between 1 and 32)
);
--> statement-breakpoint
ALTER TABLE "change" DROP CONSTRAINT "change_entity_check";--> statement-breakpoint
ALTER TABLE "issue" ADD COLUMN "completed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "issue_template" ADD COLUMN "status_id" uuid;--> statement-breakpoint
ALTER TABLE "milestone" ADD COLUMN "description" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "project_update_comment" ADD CONSTRAINT "project_update_comment_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_update_comment" ADD CONSTRAINT "project_update_comment_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_update_comment" ADD CONSTRAINT "project_update_comment_project_update_id_project_update_id_fk" FOREIGN KEY ("project_update_id") REFERENCES "public"."project_update"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_update_comment" ADD CONSTRAINT "project_update_comment_author_id_user_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_update_reaction" ADD CONSTRAINT "project_update_reaction_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_update_reaction" ADD CONSTRAINT "project_update_reaction_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_update_reaction" ADD CONSTRAINT "project_update_reaction_project_update_id_project_update_id_fk" FOREIGN KEY ("project_update_id") REFERENCES "public"."project_update"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_update_reaction" ADD CONSTRAINT "project_update_reaction_comment_id_project_update_comment_id_fk" FOREIGN KEY ("comment_id") REFERENCES "public"."project_update_comment"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_update_reaction" ADD CONSTRAINT "project_update_reaction_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "project_update_comment_project_update_id_idx" ON "project_update_comment" USING btree ("project_update_id");--> statement-breakpoint
CREATE INDEX "project_update_comment_project_id_idx" ON "project_update_comment" USING btree ("project_id");--> statement-breakpoint
CREATE INDEX "project_update_reaction_project_update_id_idx" ON "project_update_reaction" USING btree ("project_update_id");--> statement-breakpoint
CREATE INDEX "project_update_reaction_project_id_idx" ON "project_update_reaction" USING btree ("project_id");--> statement-breakpoint
CREATE UNIQUE INDEX "project_update_reaction_comment_id_user_id_emoji_unique" ON "project_update_reaction" USING btree ("comment_id","user_id","emoji") WHERE "project_update_reaction"."comment_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "project_update_reaction_update_user_id_emoji_unique" ON "project_update_reaction" USING btree ("project_update_id","user_id","emoji") WHERE "project_update_reaction"."comment_id" is null;--> statement-breakpoint
ALTER TABLE "issue_template" ADD CONSTRAINT "issue_template_status_id_team_status_id_fk" FOREIGN KEY ("status_id") REFERENCES "public"."team_status"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "change" ADD CONSTRAINT "change_entity_check" CHECK ("change"."entity" in ('workspace', 'user', 'workspace_member', 'label', 'team', 'team_member', 'team_status', 'cycle', 'project', 'project_member', 'milestone', 'project_update', 'initiative', 'initiative_project', 'initiative_update', 'project_update_comment', 'project_update_reaction', 'issue', 'issue_alias', 'issue_label', 'issue_relation', 'comment', 'reaction', 'activity_event', 'activity_event_ref', 'assignment_marker', 'saved_view', 'notification', 'issue_reminder', 'issue_subscription', 'notification_preference', 'group_collapse', 'favorite', 'issue_git_link', 'git_settings', 'issue_template', 'document', 'document_comment'));--> statement-breakpoint
ALTER TABLE "milestone" ADD CONSTRAINT "milestone_description_check" CHECK (char_length("milestone"."description") <= 100000);--> statement-breakpoint
-- Hand written. The issues that are Done: the last change into Done that the Activity has, else when they were made
-- (an issue created as Done has no such entry). A move between two Done statuses of a team is no way into Done.
-- Before the trigger below, and no `updated_at` changes.
UPDATE "issue" AS i SET "completed_at" = coalesce(
  (SELECT max(a."created_at") FROM "activity_event" a
   WHERE a."issue_id" = i."id" AND a."kind" = 'status_changed' AND a."data"->>'to' = 'done' AND a."data"->>'from' IS DISTINCT FROM 'done'),
  i."created_at"
)
WHERE i."status" = 'done';--> statement-breakpoint
-- `issue.completed_at` follows `issue.status` for every writer: set on the way into Done, kept while it stays there,
-- cleared on the way out.
CREATE FUNCTION "issue_completed_at"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."status" <> 'done' THEN
    NEW."completed_at" := NULL;
  ELSIF TG_OP = 'INSERT' THEN
    NEW."completed_at" := coalesce(NEW."completed_at", now());
  ELSIF OLD."status" <> 'done' THEN
    NEW."completed_at" := now();
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
CREATE TRIGGER "issue_completed_at" BEFORE INSERT OR UPDATE OF "status" ON "issue"
FOR EACH ROW EXECUTE FUNCTION "issue_completed_at"();

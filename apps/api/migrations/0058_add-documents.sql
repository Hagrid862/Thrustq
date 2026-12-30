CREATE TABLE "document" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"team_id" uuid,
	"project_id" uuid,
	"parent_id" uuid,
	"title" text NOT NULL,
	"content" text DEFAULT '' NOT NULL,
	"content_version" integer DEFAULT 0 NOT NULL,
	"icon" text,
	"color" text,
	"reactions" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"creator_id" uuid NOT NULL,
	"updated_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"deleted_by" uuid,
	"deleted_root_id" uuid,
	CONSTRAINT "document_title_check" CHECK (char_length(btrim("document"."title", E' \t\n\r')) between 1 and 255),
	CONSTRAINT "document_content_check" CHECK (char_length("document"."content") <= 100000),
	CONSTRAINT "document_place_check" CHECK (num_nonnulls("document"."team_id", "document"."project_id") <= 1),
	CONSTRAINT "document_icon_check" CHECK ("document"."icon" in ('folder', 'rocket', 'target', 'flag', 'star', 'bolt', 'bulb', 'bug', 'code', 'database', 'globe', 'device-mobile', 'shield', 'tool', 'chart-bar', 'users')),
	CONSTRAINT "document_color_check" CHECK ("document"."color" in ('red', 'blue', 'purple', 'orange', 'green')),
	CONSTRAINT "document_reactions_check" CHECK (jsonb_typeof("document"."reactions") = 'array')
);
--> statement-breakpoint
CREATE TABLE "document_comment" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"document_id" uuid NOT NULL,
	"parent_id" uuid,
	"author_id" uuid NOT NULL,
	"body" text NOT NULL,
	"reactions" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"edited_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"resolved_at" timestamp with time zone,
	"resolved_by" uuid,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "document_comment_body_check" CHECK (("document_comment"."deleted_at" is not null or btrim("document_comment"."body", E' \t\n\r') <> '') and char_length("document_comment"."body") <= 100000),
	CONSTRAINT "document_comment_reactions_check" CHECK (jsonb_typeof("document_comment"."reactions") = 'array'),
	CONSTRAINT "document_comment_resolved_check" CHECK (("document_comment"."resolved_at" is null) = ("document_comment"."resolved_by" is null)),
	CONSTRAINT "document_comment_resolved_root_check" CHECK ("document_comment"."resolved_at" is null or "document_comment"."parent_id" is null)
);
--> statement-breakpoint
CREATE TABLE "document_version" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"document_id" uuid NOT NULL,
	"title" text NOT NULL,
	"content" text NOT NULL,
	"author_id" uuid NOT NULL,
	"client_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "change" DROP CONSTRAINT "change_entity_check";--> statement-breakpoint
ALTER TABLE "favorite" DROP CONSTRAINT "favorite_kind_check";--> statement-breakpoint
DROP INDEX "attachment_unclaimed_idx";--> statement-breakpoint
ALTER TABLE "attachment" ADD COLUMN "document_id" uuid;--> statement-breakpoint
ALTER TABLE "document" ADD CONSTRAINT "document_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document" ADD CONSTRAINT "document_team_id_team_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."team"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document" ADD CONSTRAINT "document_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document" ADD CONSTRAINT "document_parent_id_document_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."document"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document" ADD CONSTRAINT "document_creator_id_user_id_fk" FOREIGN KEY ("creator_id") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document" ADD CONSTRAINT "document_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document" ADD CONSTRAINT "document_deleted_by_user_id_fk" FOREIGN KEY ("deleted_by") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_comment" ADD CONSTRAINT "document_comment_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_comment" ADD CONSTRAINT "document_comment_document_id_document_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."document"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_comment" ADD CONSTRAINT "document_comment_author_id_user_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_comment" ADD CONSTRAINT "document_comment_resolved_by_user_id_fk" FOREIGN KEY ("resolved_by") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_version" ADD CONSTRAINT "document_version_document_id_document_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."document"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_version" ADD CONSTRAINT "document_version_author_id_user_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "document_workspace_id_idx" ON "document" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "document_team_id_idx" ON "document" USING btree ("team_id") WHERE "document"."team_id" is not null;--> statement-breakpoint
CREATE INDEX "document_project_id_idx" ON "document" USING btree ("project_id") WHERE "document"."project_id" is not null;--> statement-breakpoint
CREATE INDEX "document_parent_id_idx" ON "document" USING btree ("parent_id") WHERE "document"."parent_id" is not null;--> statement-breakpoint
CREATE INDEX "document_deleted_at_idx" ON "document" USING btree ("deleted_at") WHERE "document"."deleted_at" is not null;--> statement-breakpoint
CREATE INDEX "document_deleted_root_id_idx" ON "document" USING btree ("deleted_root_id") WHERE "document"."deleted_root_id" is not null;--> statement-breakpoint
CREATE INDEX "document_comment_document_id_idx" ON "document_comment" USING btree ("document_id");--> statement-breakpoint
CREATE INDEX "document_comment_workspace_id_idx" ON "document_comment" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "document_version_document_id_idx" ON "document_version" USING btree ("document_id","created_at","id");--> statement-breakpoint
ALTER TABLE "attachment" ADD CONSTRAINT "attachment_document_id_document_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."document"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "attachment_document_id_idx" ON "attachment" USING btree ("document_id") WHERE "attachment"."document_id" is not null;--> statement-breakpoint
CREATE INDEX "attachment_unclaimed_idx" ON "attachment" USING btree ("created_at") WHERE "attachment"."issue_id" is null and "attachment"."document_id" is null;--> statement-breakpoint
ALTER TABLE "attachment" ADD CONSTRAINT "attachment_target_check" CHECK (num_nonnulls("attachment"."issue_id", "attachment"."document_id") <= 1);--> statement-breakpoint
ALTER TABLE "change" ADD CONSTRAINT "change_entity_check" CHECK ("change"."entity" in ('workspace', 'user', 'workspace_member', 'label', 'team', 'team_member', 'team_status', 'cycle', 'project', 'project_member', 'milestone', 'project_update', 'initiative', 'initiative_project', 'initiative_update', 'issue', 'issue_alias', 'issue_label', 'issue_relation', 'comment', 'reaction', 'activity_event', 'activity_event_ref', 'assignment_marker', 'saved_view', 'notification', 'issue_reminder', 'issue_subscription', 'notification_preference', 'group_collapse', 'favorite', 'issue_git_link', 'git_settings', 'issue_template', 'document', 'document_comment'));--> statement-breakpoint
ALTER TABLE "favorite" ADD CONSTRAINT "favorite_kind_check" CHECK ("favorite"."kind" in ('issue', 'project', 'view', 'cycle', 'document'));
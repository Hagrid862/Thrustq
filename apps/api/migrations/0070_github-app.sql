CREATE TABLE "github_account" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"github_user_id" bigint NOT NULL,
	"login" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "github_account_workspace_id_user_id_unique" UNIQUE("workspace_id","user_id"),
	CONSTRAINT "github_account_workspace_id_github_user_id_unique" UNIQUE("workspace_id","github_user_id")
);
--> statement-breakpoint
CREATE TABLE "github_app" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"app_id" bigint NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"owner_login" text NOT NULL,
	"html_url" text NOT NULL,
	"client_id" text NOT NULL,
	"client_secret_encrypted" "bytea" NOT NULL,
	"private_key_encrypted" "bytea" NOT NULL,
	"webhook_secret_encrypted" "bytea" NOT NULL,
	"link_commits" boolean DEFAULT true NOT NULL,
	"link_comments" boolean DEFAULT true NOT NULL,
	"created_by" uuid NOT NULL,
	"last_delivery_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "github_app_workspace_id_unique" UNIQUE("workspace_id")
);
--> statement-breakpoint
CREATE TABLE "github_linkback" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"app_id" uuid NOT NULL,
	"installation_id" bigint NOT NULL,
	"repository" text NOT NULL,
	"repository_private" boolean NOT NULL,
	"kind" text NOT NULL,
	"ref" text NOT NULL,
	"comment_id" bigint,
	"body" text,
	"dirty_at" timestamp with time zone,
	"attempts" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "github_linkback_target_unique" UNIQUE("workspace_id","repository","kind","ref"),
	CONSTRAINT "github_linkback_kind_check" CHECK ("github_linkback"."kind" in ('pull_request', 'commit'))
);
--> statement-breakpoint
CREATE TABLE "github_state" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"state_hash" text NOT NULL,
	"purpose" text NOT NULL,
	"workspace_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "github_state_state_hash_unique" UNIQUE("state_hash"),
	CONSTRAINT "github_state_purpose_check" CHECK ("github_state"."purpose" in ('manifest', 'account'))
);
--> statement-breakpoint
CREATE TABLE "github_sync" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"app_id" uuid NOT NULL,
	"installation_id" bigint NOT NULL,
	"repository_id" bigint NOT NULL,
	"repository" text NOT NULL,
	"repository_private" boolean NOT NULL,
	"public_allowed" boolean NOT NULL,
	"project_id" uuid NOT NULL,
	"direction" text NOT NULL,
	"lost_access" boolean DEFAULT false NOT NULL,
	"problem" text,
	"change_seq" bigint NOT NULL,
	"swept_at" timestamp with time zone DEFAULT now() NOT NULL,
	"held_at" timestamp with time zone,
	"local_since" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "github_sync_workspace_id_repository_id_unique" UNIQUE("workspace_id","repository_id"),
	CONSTRAINT "github_sync_direction_check" CHECK ("github_sync"."direction" in ('import', 'two_way'))
);
--> statement-breakpoint
CREATE TABLE "github_synced_comment" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"synced_issue_id" uuid NOT NULL,
	"comment_id" uuid,
	"github_comment_id" bigint,
	"origin" text NOT NULL,
	"github_body" text,
	"local_body" text,
	"dropped" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "github_synced_comment_comment_unique" UNIQUE("synced_issue_id","comment_id"),
	CONSTRAINT "github_synced_comment_github_unique" UNIQUE("synced_issue_id","github_comment_id"),
	CONSTRAINT "github_synced_comment_origin_check" CHECK ("github_synced_comment"."origin" in ('github', 'thrustq'))
);
--> statement-breakpoint
CREATE TABLE "github_synced_issue" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"sync_id" uuid NOT NULL,
	"issue_id" uuid,
	"number" integer,
	"github_snapshot" jsonb,
	"local_snapshot" jsonb,
	"unlinked" boolean DEFAULT false NOT NULL,
	"dirty_at" timestamp with time zone,
	"attempts" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "github_synced_issue_sync_id_number_unique" UNIQUE("sync_id","number"),
	CONSTRAINT "github_synced_issue_issue_id_unique" UNIQUE("issue_id")
);
--> statement-breakpoint
CREATE TABLE "issue_github" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"issue_id" uuid NOT NULL,
	"repository" text NOT NULL,
	"number" integer NOT NULL,
	"url" text NOT NULL,
	"author" text,
	"two_way" boolean NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "issue_github_issue_id_unique" UNIQUE("issue_id")
);
--> statement-breakpoint
ALTER TABLE "change" DROP CONSTRAINT "change_entity_check";--> statement-breakpoint
ALTER TABLE "comment" ADD COLUMN "external_author" text;--> statement-breakpoint
ALTER TABLE "github_pull_request" ADD COLUMN "installation_id" bigint;--> statement-breakpoint
ALTER TABLE "github_pull_request" ADD COLUMN "head_sha" text;--> statement-breakpoint
ALTER TABLE "github_pull_request" ADD COLUMN "review" text;--> statement-breakpoint
ALTER TABLE "github_pull_request" ADD COLUMN "checks" text;--> statement-breakpoint
ALTER TABLE "github_pull_request" ADD COLUMN "status_dirty_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "github_pull_request" ADD COLUMN "status_attempts" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "issue_git_link" ADD COLUMN "review" text;--> statement-breakpoint
ALTER TABLE "issue_git_link" ADD COLUMN "checks" text;--> statement-breakpoint
ALTER TABLE "github_account" ADD CONSTRAINT "github_account_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "github_account" ADD CONSTRAINT "github_account_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "github_app" ADD CONSTRAINT "github_app_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "github_app" ADD CONSTRAINT "github_app_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "github_linkback" ADD CONSTRAINT "github_linkback_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "github_linkback" ADD CONSTRAINT "github_linkback_app_id_github_app_id_fk" FOREIGN KEY ("app_id") REFERENCES "public"."github_app"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "github_state" ADD CONSTRAINT "github_state_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "github_state" ADD CONSTRAINT "github_state_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "github_sync" ADD CONSTRAINT "github_sync_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "github_sync" ADD CONSTRAINT "github_sync_app_id_github_app_id_fk" FOREIGN KEY ("app_id") REFERENCES "public"."github_app"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "github_sync" ADD CONSTRAINT "github_sync_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "github_synced_comment" ADD CONSTRAINT "github_synced_comment_synced_issue_id_github_synced_issue_id_fk" FOREIGN KEY ("synced_issue_id") REFERENCES "public"."github_synced_issue"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "github_synced_issue" ADD CONSTRAINT "github_synced_issue_sync_id_github_sync_id_fk" FOREIGN KEY ("sync_id") REFERENCES "public"."github_sync"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "github_synced_issue" ADD CONSTRAINT "github_synced_issue_issue_id_issue_id_fk" FOREIGN KEY ("issue_id") REFERENCES "public"."issue"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "issue_github" ADD CONSTRAINT "issue_github_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "issue_github" ADD CONSTRAINT "issue_github_issue_id_issue_id_fk" FOREIGN KEY ("issue_id") REFERENCES "public"."issue"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "github_linkback_dirty_idx" ON "github_linkback" USING btree ("dirty_at") WHERE "github_linkback"."dirty_at" is not null;--> statement-breakpoint
CREATE INDEX "github_state_expires_at_idx" ON "github_state" USING btree ("expires_at");--> statement-breakpoint
CREATE UNIQUE INDEX "github_sync_two_way_project_unique" ON "github_sync" USING btree ("project_id") WHERE "github_sync"."direction" = 'two_way';--> statement-breakpoint
CREATE INDEX "github_sync_project_id_idx" ON "github_sync" USING btree ("project_id");--> statement-breakpoint
CREATE INDEX "github_synced_issue_dirty_idx" ON "github_synced_issue" USING btree ("dirty_at") WHERE "github_synced_issue"."dirty_at" is not null;--> statement-breakpoint
ALTER TABLE "change" ADD CONSTRAINT "change_entity_check" CHECK ("change"."entity" in ('workspace', 'user', 'workspace_member', 'label', 'team', 'team_member', 'team_status', 'cycle', 'project', 'project_member', 'milestone', 'project_update', 'initiative', 'initiative_project', 'initiative_update', 'project_update_comment', 'project_update_reaction', 'issue', 'issue_alias', 'issue_label', 'issue_relation', 'comment', 'reaction', 'activity_event', 'activity_event_ref', 'assignment_marker', 'saved_view', 'dashboard', 'notification', 'page_notification', 'page_subscription', 'issue_reminder', 'issue_subscription', 'notification_preference', 'group_collapse', 'favorite', 'issue_git_link', 'issue_github', 'git_settings', 'issue_template', 'document', 'document_comment', 'document_template'));--> statement-breakpoint
ALTER TABLE "issue_git_link" ADD CONSTRAINT "issue_git_link_review_check" CHECK ("issue_git_link"."review" in ('approved', 'changes_requested'));--> statement-breakpoint
ALTER TABLE "issue_git_link" ADD CONSTRAINT "issue_git_link_checks_check" CHECK ("issue_git_link"."checks" in ('pending', 'success', 'failure'));--> statement-breakpoint
-- What is written in a private project or team never goes to GitHub, also when it is made public again before the sync
-- job looks: the two-way syncs are held the moment their place turns private, whatever changed it.
CREATE FUNCTION "github_sync_hold"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE "github_sync" AS s SET "held_at" = coalesce(s."held_at", now())
  FROM "project" AS p JOIN "team" AS t ON t."id" = p."team_id"
  WHERE p."id" = s."project_id" AND s."direction" = 'two_way' AND (p."access" = 'private' OR t."access" = 'private')
    AND (CASE WHEN TG_TABLE_NAME = 'project' THEN p."id" ELSE t."id" END) = NEW."id";
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE TRIGGER "github_sync_hold_project" AFTER UPDATE OF "access", "team_id" ON "project"
  FOR EACH ROW WHEN (OLD."access" IS DISTINCT FROM NEW."access" OR OLD."team_id" IS DISTINCT FROM NEW."team_id")
  EXECUTE FUNCTION "github_sync_hold"();
--> statement-breakpoint
CREATE TRIGGER "github_sync_hold_team" AFTER UPDATE OF "access" ON "team"
  FOR EACH ROW WHEN (OLD."access" IS DISTINCT FROM NEW."access") EXECUTE FUNCTION "github_sync_hold"();
--> statement-breakpoint
-- An issue that moves leaves its GitHub issue at once, also when it is moved back before the sync job looks: what is
-- written while it is elsewhere must not follow it to GitHub.
CREATE FUNCTION "github_synced_issue_moved"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE "github_synced_issue" SET "unlinked" = true, "dirty_at" = now() WHERE "issue_id" = NEW."id";
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE TRIGGER "github_synced_issue_moved" AFTER UPDATE OF "project_id" ON "issue"
  FOR EACH ROW WHEN (OLD."project_id" IS DISTINCT FROM NEW."project_id")
  EXECUTE FUNCTION "github_synced_issue_moved"();

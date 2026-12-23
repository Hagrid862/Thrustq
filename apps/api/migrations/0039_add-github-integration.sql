CREATE TABLE "git_settings" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"branch_format" text NOT NULL,
	CONSTRAINT "git_settings_workspace_id_unique" UNIQUE("workspace_id"),
	CONSTRAINT "git_settings_branch_format_check" CHECK (char_length("git_settings"."branch_format") <= 100)
);
--> statement-breakpoint
CREATE TABLE "github_integration" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"secret_encrypted" "bytea" NOT NULL,
	"link_commits" boolean DEFAULT true NOT NULL,
	"created_by" uuid NOT NULL,
	"last_delivery_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "github_integration_workspace_id_unique" UNIQUE("workspace_id")
);
--> statement-breakpoint
CREATE TABLE "github_pull_request" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"repository" text NOT NULL,
	"number" integer NOT NULL,
	"review_requested" boolean DEFAULT false NOT NULL,
	"merged" boolean DEFAULT false NOT NULL,
	"base_ref" text,
	"external_updated_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "github_pull_request_key_unique" UNIQUE("workspace_id","repository","number")
);
--> statement-breakpoint
CREATE TABLE "issue_git_link" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"issue_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"relation" text NOT NULL,
	"repository" text NOT NULL,
	"number" integer,
	"sha" text,
	"title" text NOT NULL,
	"url" text NOT NULL,
	"state" text NOT NULL,
	"author" text,
	"branch" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "issue_git_link_number_unique" UNIQUE("issue_id","repository","number"),
	CONSTRAINT "issue_git_link_sha_unique" UNIQUE("issue_id","repository","sha"),
	CONSTRAINT "issue_git_link_kind_check" CHECK ("issue_git_link"."kind" in ('pull_request', 'commit')),
	CONSTRAINT "issue_git_link_relation_check" CHECK ("issue_git_link"."relation" in ('closes', 'contributes', 'related')),
	CONSTRAINT "issue_git_link_state_check" CHECK ("issue_git_link"."state" in ('draft', 'open', 'in_review', 'merged', 'closed', 'pushed')),
	CONSTRAINT "issue_git_link_target_check" CHECK (("issue_git_link"."kind" = 'pull_request' and "issue_git_link"."number" is not null and "issue_git_link"."sha" is null)
        or ("issue_git_link"."kind" = 'commit' and "issue_git_link"."sha" is not null and "issue_git_link"."number" is null))
);
--> statement-breakpoint
CREATE TABLE "team_git_automation" (
	"team_id" uuid PRIMARY KEY NOT NULL,
	"rules" jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "change" DROP CONSTRAINT "change_entity_check";--> statement-breakpoint
ALTER TABLE "git_settings" ADD CONSTRAINT "git_settings_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "github_integration" ADD CONSTRAINT "github_integration_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "github_integration" ADD CONSTRAINT "github_integration_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "github_pull_request" ADD CONSTRAINT "github_pull_request_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "issue_git_link" ADD CONSTRAINT "issue_git_link_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "issue_git_link" ADD CONSTRAINT "issue_git_link_issue_id_issue_id_fk" FOREIGN KEY ("issue_id") REFERENCES "public"."issue"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_git_automation" ADD CONSTRAINT "team_git_automation_team_id_team_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."team"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "issue_git_link_pull_request_idx" ON "issue_git_link" USING btree ("workspace_id","repository","number");--> statement-breakpoint
ALTER TABLE "change" ADD CONSTRAINT "change_entity_check" CHECK ("change"."entity" in ('workspace', 'user', 'workspace_member', 'label', 'team', 'team_member', 'cycle', 'project', 'project_member', 'milestone', 'project_update', 'issue', 'issue_alias', 'issue_label', 'issue_relation', 'comment', 'reaction', 'activity_event', 'activity_event_ref', 'assignment_marker', 'saved_view', 'notification', 'issue_subscription', 'notification_preference', 'group_collapse', 'issue_git_link', 'git_settings'));
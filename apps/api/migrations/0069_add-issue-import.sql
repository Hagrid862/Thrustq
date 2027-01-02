CREATE TABLE "issue_import" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"created_by" uuid NOT NULL,
	"source" text NOT NULL,
	"status" text NOT NULL,
	"token_encrypted" "bytea",
	"token_expires_at" timestamp with time zone,
	"containers" jsonb NOT NULL,
	"container_id" text,
	"project_id" uuid,
	"mapping" jsonb,
	"preview" jsonb,
	"progress" jsonb,
	"report" jsonb,
	"error_code" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	CONSTRAINT "issue_import_source_check" CHECK ("issue_import"."source" in ('github', 'linear')),
	CONSTRAINT "issue_import_status_check" CHECK ("issue_import"."status" in ('connected', 'scanning', 'ready', 'importing', 'done', 'failed', 'canceled')),
	CONSTRAINT "issue_import_token_check" CHECK ("issue_import"."status" not in ('done', 'failed', 'canceled') or "issue_import"."token_encrypted" is null)
);
--> statement-breakpoint
CREATE TABLE "issue_import_link" (
	"workspace_id" uuid NOT NULL,
	"source" text NOT NULL,
	"kind" text NOT NULL,
	"external_id" text NOT NULL,
	"issue_id" uuid NOT NULL,
	"comment_id" uuid,
	"import_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "issue_import_link_workspace_id_source_kind_external_id_pk" PRIMARY KEY("workspace_id","source","kind","external_id"),
	CONSTRAINT "issue_import_link_source_check" CHECK ("issue_import_link"."source" in ('github', 'linear')),
	CONSTRAINT "issue_import_link_kind_check" CHECK ("issue_import_link"."kind" in ('issue', 'comment'))
);
--> statement-breakpoint
ALTER TABLE "issue_import" ADD CONSTRAINT "issue_import_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "issue_import" ADD CONSTRAINT "issue_import_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "issue_import" ADD CONSTRAINT "issue_import_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "issue_import_link" ADD CONSTRAINT "issue_import_link_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "issue_import_link" ADD CONSTRAINT "issue_import_link_issue_id_issue_id_fk" FOREIGN KEY ("issue_id") REFERENCES "public"."issue"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "issue_import_running_unique" ON "issue_import" USING btree ("workspace_id") WHERE "issue_import"."status" in ('scanning', 'importing');--> statement-breakpoint
CREATE INDEX "issue_import_workspace_id_index" ON "issue_import" USING btree ("workspace_id","created_at");--> statement-breakpoint
CREATE INDEX "issue_import_link_issue_id_index" ON "issue_import_link" USING btree ("issue_id");
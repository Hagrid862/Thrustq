CREATE TABLE "saved_view" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"user_id" uuid NOT NULL,
	"workspace_id" uuid NOT NULL,
	"name" text NOT NULL,
	"scope" text NOT NULL,
	"project_id" uuid,
	"team_id" uuid,
	"filters" jsonb NOT NULL,
	"layout" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "saved_view_name_check" CHECK (char_length(btrim("saved_view"."name", E' \t\n\r')) between 1 and 80),
	CONSTRAINT "saved_view_scope_check" CHECK ("saved_view"."scope" in ('project', 'team', 'my_issues')),
	CONSTRAINT "saved_view_layout_check" CHECK ("saved_view"."layout" in ('list', 'board')),
	CONSTRAINT "saved_view_filters_check" CHECK (jsonb_typeof("saved_view"."filters") = 'object'),
	CONSTRAINT "saved_view_scope_target_check" CHECK (("saved_view"."scope" = 'project' and "saved_view"."project_id" is not null and "saved_view"."team_id" is null)
        or ("saved_view"."scope" = 'team' and "saved_view"."team_id" is not null and "saved_view"."project_id" is null)
        or ("saved_view"."scope" = 'my_issues' and "saved_view"."project_id" is null and "saved_view"."team_id" is null))
);
--> statement-breakpoint
ALTER TABLE "saved_view" ADD CONSTRAINT "saved_view_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "saved_view" ADD CONSTRAINT "saved_view_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "saved_view" ADD CONSTRAINT "saved_view_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "saved_view" ADD CONSTRAINT "saved_view_team_id_team_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."team"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "saved_view_user_id_idx" ON "saved_view" USING btree ("user_id");
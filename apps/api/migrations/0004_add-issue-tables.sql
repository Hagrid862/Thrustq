CREATE TABLE "activity_event" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"issue_id" uuid NOT NULL,
	"actor_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"data" jsonb NOT NULL,
	"comment_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "activity_event_kind_check" CHECK ("activity_event"."kind" in ('issue_created', 'title_changed', 'description_changed', 'status_changed', 'priority_changed', 'assignee_changed', 'label_added', 'label_removed', 'due_date_changed', 'parent_changed', 'moved', 'comment_created', 'comment_edited', 'comment_deleted'))
);
--> statement-breakpoint
CREATE TABLE "activity_event_ref" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"activity_event_id" uuid NOT NULL,
	"side" text NOT NULL,
	"project_id" uuid NOT NULL,
	"number" integer NOT NULL,
	CONSTRAINT "activity_event_ref_activity_event_id_side_unique" UNIQUE("activity_event_id","side"),
	CONSTRAINT "activity_event_ref_side_check" CHECK ("activity_event_ref"."side" in ('from', 'to'))
);
--> statement-breakpoint
CREATE TABLE "assignment_marker" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"issue_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"assigned_at" timestamp with time zone NOT NULL,
	"assignment_seen_at" timestamp with time zone,
	CONSTRAINT "assignment_marker_issue_id_unique" UNIQUE("issue_id")
);
--> statement-breakpoint
CREATE TABLE "comment" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"issue_id" uuid NOT NULL,
	"author_id" uuid NOT NULL,
	"body" text NOT NULL,
	"edited_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "comment_body_check" CHECK (btrim("comment"."body", E' \t\n\r') <> '' and char_length("comment"."body") <= 100000)
);
--> statement-breakpoint
CREATE TABLE "issue" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"project_id" uuid NOT NULL,
	"number" integer NOT NULL,
	"title" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"description_version" integer DEFAULT 0 NOT NULL,
	"status" text DEFAULT 'backlog' NOT NULL,
	"priority" text DEFAULT 'none' NOT NULL,
	"assignee_id" uuid,
	"creator_id" uuid NOT NULL,
	"parent_id" uuid,
	"due_date" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "issue_project_id_number_unique" UNIQUE("project_id","number"),
	CONSTRAINT "issue_id_project_id_unique" UNIQUE("id","project_id"),
	CONSTRAINT "issue_title_check" CHECK (char_length(btrim("issue"."title", E' \t\n\r')) between 1 and 255),
	CONSTRAINT "issue_description_check" CHECK (char_length("issue"."description") <= 100000),
	CONSTRAINT "issue_status_check" CHECK ("issue"."status" in ('backlog', 'todo', 'in_progress', 'in_review', 'done', 'canceled')),
	CONSTRAINT "issue_priority_check" CHECK ("issue"."priority" in ('urgent', 'high', 'medium', 'low', 'none'))
);
--> statement-breakpoint
CREATE TABLE "issue_alias" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"issue_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"number" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "issue_alias_project_id_number_unique" UNIQUE("project_id","number")
);
--> statement-breakpoint
CREATE TABLE "issue_label" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"issue_id" uuid NOT NULL,
	"label_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "issue_label_issue_id_label_id_unique" UNIQUE("issue_id","label_id")
);
--> statement-breakpoint
CREATE TABLE "label" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"name" text NOT NULL,
	"color" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "label_name_check" CHECK (char_length(btrim("label"."name", E' \t\n\r')) between 1 and 80),
	CONSTRAINT "label_color_check" CHECK ("label"."color" in ('red', 'blue', 'purple', 'orange', 'green'))
);
--> statement-breakpoint
ALTER TABLE "activity_event" ADD CONSTRAINT "activity_event_issue_id_issue_id_fk" FOREIGN KEY ("issue_id") REFERENCES "public"."issue"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "activity_event" ADD CONSTRAINT "activity_event_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "activity_event_ref" ADD CONSTRAINT "activity_event_ref_activity_event_id_activity_event_id_fk" FOREIGN KEY ("activity_event_id") REFERENCES "public"."activity_event"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "activity_event_ref" ADD CONSTRAINT "activity_event_ref_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assignment_marker" ADD CONSTRAINT "assignment_marker_issue_id_issue_id_fk" FOREIGN KEY ("issue_id") REFERENCES "public"."issue"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assignment_marker" ADD CONSTRAINT "assignment_marker_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comment" ADD CONSTRAINT "comment_issue_id_issue_id_fk" FOREIGN KEY ("issue_id") REFERENCES "public"."issue"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comment" ADD CONSTRAINT "comment_author_id_user_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "issue" ADD CONSTRAINT "issue_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "issue" ADD CONSTRAINT "issue_assignee_id_user_id_fk" FOREIGN KEY ("assignee_id") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "issue" ADD CONSTRAINT "issue_creator_id_user_id_fk" FOREIGN KEY ("creator_id") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "issue" ADD CONSTRAINT "issue_parent_fk" FOREIGN KEY ("parent_id","project_id") REFERENCES "public"."issue"("id","project_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "issue_alias" ADD CONSTRAINT "issue_alias_issue_id_issue_id_fk" FOREIGN KEY ("issue_id") REFERENCES "public"."issue"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "issue_alias" ADD CONSTRAINT "issue_alias_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "issue_label" ADD CONSTRAINT "issue_label_issue_id_issue_id_fk" FOREIGN KEY ("issue_id") REFERENCES "public"."issue"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "issue_label" ADD CONSTRAINT "issue_label_label_id_label_id_fk" FOREIGN KEY ("label_id") REFERENCES "public"."label"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "label" ADD CONSTRAINT "label_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "activity_event_issue_id_created_at_idx" ON "activity_event" USING btree ("issue_id","created_at");--> statement-breakpoint
CREATE INDEX "activity_event_ref_project_id_idx" ON "activity_event_ref" USING btree ("project_id");--> statement-breakpoint
CREATE INDEX "assignment_marker_user_id_unseen_idx" ON "assignment_marker" USING btree ("user_id") WHERE "assignment_marker"."assignment_seen_at" is null;--> statement-breakpoint
CREATE INDEX "comment_issue_id_created_at_idx" ON "comment" USING btree ("issue_id","created_at");--> statement-breakpoint
CREATE INDEX "issue_project_id_status_idx" ON "issue" USING btree ("project_id","status");--> statement-breakpoint
CREATE INDEX "issue_assignee_id_idx" ON "issue" USING btree ("assignee_id") WHERE "issue"."assignee_id" is not null;--> statement-breakpoint
CREATE INDEX "issue_parent_id_idx" ON "issue" USING btree ("parent_id") WHERE "issue"."parent_id" is not null;--> statement-breakpoint
CREATE INDEX "issue_alias_issue_id_idx" ON "issue_alias" USING btree ("issue_id");--> statement-breakpoint
CREATE INDEX "issue_label_label_id_idx" ON "issue_label" USING btree ("label_id");--> statement-breakpoint
CREATE UNIQUE INDEX "label_workspace_id_lower_name_unique" ON "label" USING btree ("workspace_id",lower("name"));
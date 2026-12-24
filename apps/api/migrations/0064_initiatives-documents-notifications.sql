CREATE TABLE "document_template" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"team_id" uuid,
	"name" text NOT NULL,
	"title" text NOT NULL,
	"content" text DEFAULT '' NOT NULL,
	"icon" text,
	"color" text,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "document_template_name_check" CHECK (char_length(btrim("document_template"."name", E' \t\n\r')) between 1 and 80),
	CONSTRAINT "document_template_title_check" CHECK (char_length("document_template"."title") <= 255),
	CONSTRAINT "document_template_content_check" CHECK (char_length("document_template"."content") <= 100000),
	CONSTRAINT "document_template_icon_check" CHECK ("document_template"."icon" in ('folder', 'rocket', 'target', 'flag', 'star', 'bolt', 'bulb', 'bug', 'code', 'database', 'globe', 'device-mobile', 'shield', 'tool', 'chart-bar', 'users')),
	CONSTRAINT "document_template_color_check" CHECK ("document_template"."color" in ('red', 'blue', 'purple', 'orange', 'green'))
);
--> statement-breakpoint
CREATE TABLE "page_notification" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"initiative_id" uuid,
	"document_id" uuid,
	"type" text NOT NULL,
	"actor_id" uuid NOT NULL,
	"comment_id" uuid,
	"data" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"read_at" timestamp with time zone,
	"snoozed_until" timestamp with time zone,
	"emailed_at" timestamp with time zone,
	"pushed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "page_notification_subject_check" CHECK (num_nonnulls("page_notification"."initiative_id", "page_notification"."document_id") = 1),
	CONSTRAINT "page_notification_type_check" CHECK ("page_notification"."type" in ('mentioned', 'commented', 'initiative_updated')),
	CONSTRAINT "page_notification_data_check" CHECK (jsonb_typeof("page_notification"."data") = 'object')
);
--> statement-breakpoint
CREATE TABLE "page_subscription" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"initiative_id" uuid,
	"document_id" uuid,
	"subscribed" boolean NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "page_subscription_user_id_initiative_id_unique" UNIQUE("user_id","initiative_id"),
	CONSTRAINT "page_subscription_user_id_document_id_unique" UNIQUE("user_id","document_id"),
	CONSTRAINT "page_subscription_subject_check" CHECK (num_nonnulls("page_subscription"."initiative_id", "page_subscription"."document_id") = 1)
);
--> statement-breakpoint
ALTER TABLE "change" DROP CONSTRAINT "change_entity_check";--> statement-breakpoint
ALTER TABLE "favorite" DROP CONSTRAINT "favorite_kind_check";--> statement-breakpoint
ALTER TABLE "notification_preference" DROP CONSTRAINT "notification_preference_type_check";--> statement-breakpoint
ALTER TABLE "initiative" ADD COLUMN "parent_id" uuid;--> statement-breakpoint
ALTER TABLE "document_template" ADD CONSTRAINT "document_template_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_template" ADD CONSTRAINT "document_template_team_id_team_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."team"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_template" ADD CONSTRAINT "document_template_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "page_notification" ADD CONSTRAINT "page_notification_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "page_notification" ADD CONSTRAINT "page_notification_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "page_notification" ADD CONSTRAINT "page_notification_initiative_id_initiative_id_fk" FOREIGN KEY ("initiative_id") REFERENCES "public"."initiative"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "page_notification" ADD CONSTRAINT "page_notification_document_id_document_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."document"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "page_notification" ADD CONSTRAINT "page_notification_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "page_subscription" ADD CONSTRAINT "page_subscription_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "page_subscription" ADD CONSTRAINT "page_subscription_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "page_subscription" ADD CONSTRAINT "page_subscription_initiative_id_initiative_id_fk" FOREIGN KEY ("initiative_id") REFERENCES "public"."initiative"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "page_subscription" ADD CONSTRAINT "page_subscription_document_id_document_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."document"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "document_template_workspace_id_idx" ON "document_template" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "document_template_team_id_idx" ON "document_template" USING btree ("team_id") WHERE "document_template"."team_id" is not null;--> statement-breakpoint
CREATE INDEX "page_notification_user_id_workspace_id_created_at_idx" ON "page_notification" USING btree ("user_id","workspace_id","created_at");--> statement-breakpoint
CREATE INDEX "page_notification_initiative_id_idx" ON "page_notification" USING btree ("initiative_id") WHERE "page_notification"."initiative_id" is not null;--> statement-breakpoint
CREATE INDEX "page_notification_document_id_idx" ON "page_notification" USING btree ("document_id") WHERE "page_notification"."document_id" is not null;--> statement-breakpoint
CREATE INDEX "page_notification_created_at_idx" ON "page_notification" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "page_notification_user_id_emailed_at_idx" ON "page_notification" USING btree ("user_id","emailed_at") WHERE "page_notification"."emailed_at" is not null;--> statement-breakpoint
CREATE INDEX "page_subscription_initiative_id_idx" ON "page_subscription" USING btree ("initiative_id") WHERE "page_subscription"."initiative_id" is not null;--> statement-breakpoint
CREATE INDEX "page_subscription_document_id_idx" ON "page_subscription" USING btree ("document_id") WHERE "page_subscription"."document_id" is not null;--> statement-breakpoint
ALTER TABLE "initiative" ADD CONSTRAINT "initiative_parent_fk" FOREIGN KEY ("parent_id","workspace_id") REFERENCES "public"."initiative"("id","workspace_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "initiative_parent_id_idx" ON "initiative" USING btree ("parent_id") WHERE "initiative"."parent_id" is not null;--> statement-breakpoint
ALTER TABLE "change" ADD CONSTRAINT "change_entity_check" CHECK ("change"."entity" in ('workspace', 'user', 'workspace_member', 'label', 'team', 'team_member', 'team_status', 'cycle', 'project', 'project_member', 'milestone', 'project_update', 'initiative', 'initiative_project', 'initiative_update', 'project_update_comment', 'project_update_reaction', 'issue', 'issue_alias', 'issue_label', 'issue_relation', 'comment', 'reaction', 'activity_event', 'activity_event_ref', 'assignment_marker', 'saved_view', 'dashboard', 'notification', 'page_notification', 'page_subscription', 'issue_reminder', 'issue_subscription', 'notification_preference', 'group_collapse', 'favorite', 'issue_git_link', 'git_settings', 'issue_template', 'document', 'document_comment', 'document_template'));--> statement-breakpoint
ALTER TABLE "favorite" ADD CONSTRAINT "favorite_kind_check" CHECK ("favorite"."kind" in ('issue', 'project', 'view', 'cycle', 'document', 'initiative'));--> statement-breakpoint
ALTER TABLE "initiative" ADD CONSTRAINT "initiative_parent_check" CHECK ("initiative"."parent_id" <> "initiative"."id");--> statement-breakpoint
ALTER TABLE "notification_preference" ADD CONSTRAINT "notification_preference_type_check" CHECK ("notification_preference"."type" in ('assigned', 'mentioned', 'commented', 'status_changed', 'reacted', 'reminder', 'due_soon', 'initiative_updated'));
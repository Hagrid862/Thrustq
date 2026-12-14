CREATE TABLE "invitation" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"team_id" uuid,
	"project_id" uuid,
	"kind" text NOT NULL,
	"email" text,
	"token_hash" "bytea",
	"invited_by_id" uuid NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"accepted_at" timestamp with time zone,
	"accepted_by_id" uuid,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "invitation_token_hash_unique" UNIQUE("token_hash"),
	CONSTRAINT "invitation_kind_check" CHECK ("invitation"."kind" in ('email', 'link')),
	CONSTRAINT "invitation_email_check" CHECK (("invitation"."kind" = 'email' and "invitation"."email" is not null) or ("invitation"."kind" = 'link' and "invitation"."email" is null)),
	CONSTRAINT "invitation_link_token_check" CHECK ("invitation"."kind" <> 'link' or "invitation"."token_hash" is not null),
	CONSTRAINT "invitation_project_team_check" CHECK ("invitation"."project_id" is null or "invitation"."team_id" is not null)
);
--> statement-breakpoint
ALTER TABLE "sign_in_request" ADD COLUMN "invitation_id" uuid;--> statement-breakpoint
ALTER TABLE "invitation" ADD CONSTRAINT "invitation_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invitation" ADD CONSTRAINT "invitation_invited_by_id_user_id_fk" FOREIGN KEY ("invited_by_id") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invitation" ADD CONSTRAINT "invitation_accepted_by_id_user_id_fk" FOREIGN KEY ("accepted_by_id") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invitation" ADD CONSTRAINT "invitation_team_fk" FOREIGN KEY ("team_id","workspace_id") REFERENCES "public"."team"("id","workspace_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invitation" ADD CONSTRAINT "invitation_project_fk" FOREIGN KEY ("project_id","team_id") REFERENCES "public"."project"("id","team_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "invitation_open_email_unique" ON "invitation" USING btree ("workspace_id","email",coalesce("team_id", '00000000-0000-0000-0000-000000000000'::uuid),coalesce("project_id", '00000000-0000-0000-0000-000000000000'::uuid)) WHERE "invitation"."kind" = 'email' and "invitation"."accepted_at" is null and "invitation"."revoked_at" is null;--> statement-breakpoint
CREATE INDEX "invitation_workspace_id_pending_idx" ON "invitation" USING btree ("workspace_id") WHERE "invitation"."accepted_at" is null and "invitation"."revoked_at" is null;--> statement-breakpoint
CREATE INDEX "invitation_expires_at_idx" ON "invitation" USING btree ("expires_at");--> statement-breakpoint
ALTER TABLE "sign_in_request" ADD CONSTRAINT "sign_in_request_invitation_id_invitation_id_fk" FOREIGN KEY ("invitation_id") REFERENCES "public"."invitation"("id") ON DELETE set null ON UPDATE no action;
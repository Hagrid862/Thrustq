CREATE TABLE "project" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"team_id" uuid NOT NULL,
	"name" text NOT NULL,
	"prefix" text NOT NULL,
	"access" text NOT NULL,
	"archived_at" timestamp with time zone,
	"next_issue_number" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "project_workspace_id_prefix_unique" UNIQUE("workspace_id","prefix"),
	CONSTRAINT "project_id_team_id_unique" UNIQUE("id","team_id"),
	CONSTRAINT "project_name_check" CHECK (char_length(btrim("project"."name", E' \t\n\r')) between 1 and 80),
	CONSTRAINT "project_prefix_check" CHECK ("project"."prefix" ~ '^[A-Z]{2,5}$'),
	CONSTRAINT "project_access_check" CHECK ("project"."access" in ('public', 'private'))
);
--> statement-breakpoint
CREATE TABLE "project_member" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"project_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "project_member_project_id_user_id_unique" UNIQUE("project_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "team" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"name" text NOT NULL,
	"default_project_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "team_default_project_id_unique" UNIQUE("default_project_id"),
	CONSTRAINT "team_name_check" CHECK (char_length(btrim("team"."name", E' \t\n\r')) between 1 and 80)
);
--> statement-breakpoint
CREATE TABLE "team_member" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"team_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "team_member_team_id_user_id_unique" UNIQUE("team_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "user" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"email" text NOT NULL,
	"name" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_email_unique" UNIQUE("email"),
	CONSTRAINT "user_name_check" CHECK (char_length(btrim("user"."name", E' \t\n\r')) between 1 and 80)
);
--> statement-breakpoint
CREATE TABLE "workspace" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"name" text NOT NULL,
	"slug" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workspace_slug_unique" UNIQUE("slug"),
	CONSTRAINT "workspace_name_check" CHECK (char_length(btrim("workspace"."name", E' \t\n\r')) between 1 and 80),
	CONSTRAINT "workspace_slug_check" CHECK ("workspace"."slug" ~ '^[a-z0-9][a-z0-9-]{1,39}$')
);
--> statement-breakpoint
CREATE TABLE "workspace_member" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"role" text NOT NULL,
	"removed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workspace_member_workspace_id_user_id_unique" UNIQUE("workspace_id","user_id"),
	CONSTRAINT "workspace_member_role_check" CHECK ("workspace_member"."role" in ('owner', 'member'))
);
--> statement-breakpoint
DROP TABLE "probes" CASCADE;--> statement-breakpoint
ALTER TABLE "project" ADD CONSTRAINT "project_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project" ADD CONSTRAINT "project_team_id_team_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."team"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_member" ADD CONSTRAINT "project_member_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_member" ADD CONSTRAINT "project_member_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team" ADD CONSTRAINT "team_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team" ADD CONSTRAINT "team_default_project_fk" FOREIGN KEY ("default_project_id","id") REFERENCES "public"."project"("id","team_id") ON DELETE restrict ON UPDATE no action DEFERRABLE INITIALLY DEFERRED;--> statement-breakpoint
ALTER TABLE "team_member" ADD CONSTRAINT "team_member_team_id_team_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."team"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_member" ADD CONSTRAINT "team_member_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_member" ADD CONSTRAINT "workspace_member_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_member" ADD CONSTRAINT "workspace_member_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "project_team_id_idx" ON "project" USING btree ("team_id");--> statement-breakpoint
CREATE INDEX "project_member_user_id_idx" ON "project_member" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "team_workspace_id_idx" ON "team" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "team_member_user_id_idx" ON "team_member" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "workspace_member_user_id_current_idx" ON "workspace_member" USING btree ("user_id") WHERE "workspace_member"."removed_at" is null;--> statement-breakpoint
-- Hand-written from here: drizzle-kit has no triggers.
-- D15: a project's prefix never changes.
CREATE FUNCTION "project_prefix_immutable"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
	RAISE EXCEPTION 'project.prefix never changes (D15)'
		USING ERRCODE = 'check_violation', CONSTRAINT = 'project_prefix_immutable';
END;
$$;--> statement-breakpoint
CREATE TRIGGER "project_prefix_immutable"
	BEFORE UPDATE OF "prefix" ON "project"
	FOR EACH ROW WHEN (OLD."prefix" IS DISTINCT FROM NEW."prefix")
	EXECUTE FUNCTION "project_prefix_immutable"();--> statement-breakpoint
-- D21: the project a team points to as its Triage project is public and not archived.
-- Checked at commit, like team_default_project_fk, because the team is inserted before its project.
CREATE FUNCTION "triage_project_open"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
	triage_id uuid;
BEGIN
	IF TG_TABLE_NAME = 'team' THEN
		triage_id := NEW."default_project_id";
	ELSE
		triage_id := NEW."id";
	END IF;
	IF EXISTS (
		SELECT 1 FROM "project" p JOIN "team" t ON t."default_project_id" = p."id"
		WHERE p."id" = triage_id AND (p."access" <> 'public' OR p."archived_at" IS NOT NULL)
	) THEN
		RAISE EXCEPTION 'the Triage project of a team is public and not archived (D21)'
			USING ERRCODE = 'check_violation', CONSTRAINT = 'triage_project_open';
	END IF;
	RETURN NULL;
END;
$$;--> statement-breakpoint
CREATE CONSTRAINT TRIGGER "team_triage_project_open"
	AFTER INSERT OR UPDATE OF "default_project_id" ON "team"
	DEFERRABLE INITIALLY DEFERRED
	FOR EACH ROW EXECUTE FUNCTION "triage_project_open"();--> statement-breakpoint
CREATE CONSTRAINT TRIGGER "project_triage_project_open"
	AFTER UPDATE OF "access", "archived_at" ON "project"
	DEFERRABLE INITIALLY DEFERRED
	FOR EACH ROW EXECUTE FUNCTION "triage_project_open"();

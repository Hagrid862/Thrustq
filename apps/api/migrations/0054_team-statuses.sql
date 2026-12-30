CREATE TABLE "team_status" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"team_id" uuid NOT NULL,
	"category" text NOT NULL,
	"name" text NOT NULL,
	"color" text,
	"position" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "team_status_category_check" CHECK ("team_status"."category" in ('backlog', 'todo', 'in_progress', 'in_review', 'done', 'canceled')),
	CONSTRAINT "team_status_name_check" CHECK (char_length(btrim("team_status"."name", E' \t\n\r')) between 1 and 40),
	CONSTRAINT "team_status_color_check" CHECK ("team_status"."color" in ('red', 'blue', 'purple', 'orange', 'green'))
);
--> statement-breakpoint
ALTER TABLE "change" DROP CONSTRAINT "change_entity_check";--> statement-breakpoint
ALTER TABLE "issue" ADD COLUMN "status_id" uuid;--> statement-breakpoint
ALTER TABLE "team_status" ADD CONSTRAINT "team_status_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_status" ADD CONSTRAINT "team_status_team_fk" FOREIGN KEY ("team_id","workspace_id") REFERENCES "public"."team"("id","workspace_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "team_status_team_id_lower_name_unique" ON "team_status" USING btree ("team_id",lower("name"));--> statement-breakpoint
ALTER TABLE "issue" ADD CONSTRAINT "issue_status_id_team_status_id_fk" FOREIGN KEY ("status_id") REFERENCES "public"."team_status"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "issue_status_id_idx" ON "issue" USING btree ("status_id") WHERE "issue"."status_id" is not null;--> statement-breakpoint
ALTER TABLE "change" ADD CONSTRAINT "change_entity_check" CHECK ("change"."entity" in ('workspace', 'user', 'workspace_member', 'label', 'team', 'team_member', 'team_status', 'cycle', 'project', 'project_member', 'milestone', 'project_update', 'issue', 'issue_alias', 'issue_label', 'issue_relation', 'comment', 'reaction', 'activity_event', 'activity_event_ref', 'assignment_marker', 'saved_view', 'notification', 'issue_reminder', 'issue_subscription', 'notification_preference', 'group_collapse', 'favorite', 'issue_git_link', 'git_settings', 'issue_template'));--> statement-breakpoint
-- Hand written. Every team has at least one status in each category: a new team gets the six defaults here, so no
-- writer of `team` can forget them. The names are `DEFAULT_TEAM_STATUS_NAMES` of the shared package.
CREATE FUNCTION "team_default_statuses"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO "team_status" ("workspace_id", "team_id", "category", "name")
  VALUES
    (NEW."workspace_id", NEW."id", 'backlog', 'Backlog'),
    (NEW."workspace_id", NEW."id", 'todo', 'Todo'),
    (NEW."workspace_id", NEW."id", 'in_progress', 'In Progress'),
    (NEW."workspace_id", NEW."id", 'in_review', 'In Review'),
    (NEW."workspace_id", NEW."id", 'done', 'Done'),
    (NEW."workspace_id", NEW."id", 'canceled', 'Canceled');
  RETURN NULL;
END
$$;--> statement-breakpoint
CREATE TRIGGER "team_default_statuses" AFTER INSERT ON "team"
FOR EACH ROW EXECUTE FUNCTION "team_default_statuses"();--> statement-breakpoint
-- The teams that exist, then their issues: one join, before the trigger below, so the issue table is locked no longer
-- than one rewrite of its rows takes. No row changes its `status`.
INSERT INTO "team_status" ("workspace_id", "team_id", "category", "name")
SELECT t."workspace_id", t."id", s."category", s."name"
FROM "team" t
CROSS JOIN (VALUES
  ('backlog', 'Backlog'),
  ('todo', 'Todo'),
  ('in_progress', 'In Progress'),
  ('in_review', 'In Review'),
  ('done', 'Done'),
  ('canceled', 'Canceled')
) AS s("category", "name");--> statement-breakpoint
UPDATE "issue" AS i SET "status_id" = s."id"
FROM "project" p, "team_status" s
WHERE p."id" = i."project_id" AND s."team_id" = p."team_id" AND s."category" = i."status";--> statement-breakpoint
-- `issue.status` is the category, `issue.status_id` the team's status inside it. Everything that writes only the
-- category (older clients, offline changes, GitHub automation, auto-close, imports) and every move to another team
-- gets a status that fits here: the one of the same name, else the category's first. A status the row did not have is
-- held (`for key share`) until the write commits: one that `team_status.delete` is removing is waited for and then
-- passed over, where the foreign key would fail the whole write.
CREATE FUNCTION "issue_status_assign"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  owning_team uuid;
  prior_name text;
BEGIN
  SELECT "team_id" INTO owning_team FROM "project" WHERE "id" = NEW."project_id";
  IF TG_OP = 'UPDATE' THEN
    -- The status it has already, still fitting: nothing to hold, the delete of it moves this row itself.
    IF NEW."status_id" = OLD."status_id" AND EXISTS (
      SELECT 1 FROM "team_status"
      WHERE "id" = NEW."status_id" AND "team_id" = owning_team AND "category" = NEW."status"
    ) THEN
      RETURN NEW;
    END IF;
    SELECT lower("name") INTO prior_name FROM "team_status" WHERE "id" = OLD."status_id";
  END IF;
  IF NEW."status_id" IS NOT NULL THEN
    PERFORM 1 FROM "team_status"
    WHERE "id" = NEW."status_id" AND "team_id" = owning_team AND "category" = NEW."status"
    FOR KEY SHARE;
    IF FOUND THEN
      RETURN NEW;
    END IF;
  END IF;
  SELECT "id" INTO NEW."status_id" FROM "team_status"
  WHERE "team_id" = owning_team AND "category" = NEW."status"
  ORDER BY (lower("name") = prior_name) DESC NULLS LAST, "position", "id"
  LIMIT 1
  FOR KEY SHARE;
  RETURN NEW;
END
$$;--> statement-breakpoint
CREATE TRIGGER "issue_status_assign" BEFORE INSERT OR UPDATE OF "status", "status_id", "project_id" ON "issue"
FOR EACH ROW EXECUTE FUNCTION "issue_status_assign"();

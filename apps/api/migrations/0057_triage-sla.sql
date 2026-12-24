ALTER TABLE "group_collapse" DROP CONSTRAINT "group_collapse_status_check";--> statement-breakpoint
ALTER TABLE "issue" DROP CONSTRAINT "issue_status_check";--> statement-breakpoint
ALTER TABLE "team_status" DROP CONSTRAINT "team_status_category_check";--> statement-breakpoint
ALTER TABLE "issue" ADD COLUMN "sla_started_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "issue" ADD COLUMN "sla_breaches_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "issue" ADD COLUMN "sla_completed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "issue" ADD COLUMN "snoozed_until" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "issue" ADD COLUMN "snoozed_by" uuid;--> statement-breakpoint
ALTER TABLE "issue" ADD COLUMN "sla_risk_noticed_for" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "issue" ADD COLUMN "sla_breach_noticed_for" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "team" ADD COLUMN "triage_enabled" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "team" ADD COLUMN "sla_urgent_hours" integer;--> statement-breakpoint
ALTER TABLE "team" ADD COLUMN "sla_high_hours" integer;--> statement-breakpoint
ALTER TABLE "team" ADD COLUMN "sla_medium_hours" integer;--> statement-breakpoint
ALTER TABLE "team" ADD COLUMN "sla_low_hours" integer;--> statement-breakpoint
CREATE INDEX "issue_snoozed_until_idx" ON "issue" USING btree ("snoozed_until") WHERE "issue"."snoozed_by" is not null;--> statement-breakpoint
CREATE INDEX "issue_sla_running_idx" ON "issue" USING btree ("sla_breaches_at") WHERE "issue"."sla_completed_at" is null and "issue"."sla_breach_noticed_for" is distinct from "issue"."sla_breaches_at";--> statement-breakpoint
ALTER TABLE "group_collapse" ADD CONSTRAINT "group_collapse_status_check" CHECK ("group_collapse"."status" in ('triage', 'backlog', 'todo', 'in_progress', 'in_review', 'done', 'canceled', 'duplicate'));--> statement-breakpoint
ALTER TABLE "issue" ADD CONSTRAINT "issue_status_check" CHECK ("issue"."status" in ('triage', 'backlog', 'todo', 'in_progress', 'in_review', 'done', 'canceled', 'duplicate'));--> statement-breakpoint
ALTER TABLE "team" ADD CONSTRAINT "team_sla_hours_check" CHECK (least("team"."sla_urgent_hours", "team"."sla_high_hours", "team"."sla_medium_hours", "team"."sla_low_hours") >= 1 and greatest("team"."sla_urgent_hours", "team"."sla_high_hours", "team"."sla_medium_hours", "team"."sla_low_hours") <= 8760);--> statement-breakpoint
ALTER TABLE "team_status" ADD CONSTRAINT "team_status_category_check" CHECK ("team_status"."category" in ('triage', 'backlog', 'todo', 'in_progress', 'in_review', 'done', 'canceled', 'duplicate'));--> statement-breakpoint
-- Hand written. Every team has one `triage` and one `duplicate` status as well (#708, #773): the defaults of a new
-- team, then the teams that exist. A team that has a status of that name already gets it with a number. The names are
-- `DEFAULT_TEAM_STATUS_NAMES` of the shared package.
CREATE OR REPLACE FUNCTION "team_default_statuses"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO "team_status" ("workspace_id", "team_id", "category", "name")
  VALUES
    (NEW."workspace_id", NEW."id", 'triage', 'Triage'),
    (NEW."workspace_id", NEW."id", 'backlog', 'Backlog'),
    (NEW."workspace_id", NEW."id", 'todo', 'Todo'),
    (NEW."workspace_id", NEW."id", 'in_progress', 'In Progress'),
    (NEW."workspace_id", NEW."id", 'in_review', 'In Review'),
    (NEW."workspace_id", NEW."id", 'done', 'Done'),
    (NEW."workspace_id", NEW."id", 'canceled', 'Canceled'),
    (NEW."workspace_id", NEW."id", 'duplicate', 'Duplicate');
  RETURN NULL;
END
$$;--> statement-breakpoint
INSERT INTO "team_status" ("workspace_id", "team_id", "category", "name")
SELECT t."workspace_id", t."id", s."category", (
  SELECT c."name"
  FROM (
    SELECT n, CASE WHEN n = 1 THEN s."name" ELSE s."name" || ' (' || n || ')' END AS "name"
    FROM generate_series(1, 31) AS n
  ) AS c
  WHERE NOT EXISTS (
    SELECT 1 FROM "team_status" o WHERE o."team_id" = t."id" AND lower(o."name") = lower(c."name")
  )
  ORDER BY c.n
  LIMIT 1
)
FROM "team" t
CROSS JOIN (VALUES ('triage', 'Triage'), ('duplicate', 'Duplicate')) AS s("category", "name");--> statement-breakpoint
-- The SLA of an issue, from the rules of the team that owns its project, and no snooze outside triage. A trigger, so
-- every writer of an issue gets them: the mutations, GitHub automation, the jobs. `slaAfter` of the shared package says
-- the same for an offline client (`schema-sla.spec.ts` compares them). `thrustq.sla_at`, set for one transaction, is
-- when the person made a change that waited offline; without it the time is now.
CREATE FUNCTION "issue_triage_sla"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  rule_hours integer;
  made_at timestamptz;
  closed boolean;
  changed boolean;
BEGIN
  IF NEW."status" <> 'triage' THEN
    NEW."snoozed_until" := NULL;
  END IF;
  IF NEW."status" IN ('canceled', 'duplicate') THEN
    NEW."sla_started_at" := NULL;
    NEW."sla_breaches_at" := NULL;
    NEW."sla_completed_at" := NULL;
    RETURN NEW;
  END IF;
  closed := NEW."status" = 'done';
  IF TG_OP = 'INSERT' THEN
    -- A row that brings its times keeps them.
    IF closed OR NEW."sla_started_at" IS NOT NULL THEN
      RETURN NEW;
    END IF;
    changed := true;
  ELSE
    changed := NEW."priority" <> OLD."priority" OR (NOT closed AND OLD."status" IN ('done', 'canceled', 'duplicate'));
    IF NOT changed AND NEW."project_id" <> OLD."project_id" THEN
      changed := (SELECT "team_id" FROM "project" WHERE "id" = NEW."project_id")
        <> (SELECT "team_id" FROM "project" WHERE "id" = OLD."project_id");
    END IF;
  END IF;
  made_at := coalesce(nullif(current_setting('thrustq.sla_at', true), '')::timestamptz, now());
  IF closed THEN
    IF NEW."sla_started_at" IS NOT NULL THEN
      NEW."sla_completed_at" := coalesce(NEW."sla_completed_at", made_at);
    END IF;
    RETURN NEW;
  END IF;
  NEW."sla_completed_at" := NULL;
  IF changed THEN
    SELECT CASE NEW."priority"
        WHEN 'urgent' THEN t."sla_urgent_hours"
        WHEN 'high' THEN t."sla_high_hours"
        WHEN 'medium' THEN t."sla_medium_hours"
        WHEN 'low' THEN t."sla_low_hours"
      END
    INTO rule_hours
    FROM "project" p JOIN "team" t ON t."id" = p."team_id"
    WHERE p."id" = NEW."project_id";
    IF rule_hours IS NULL THEN
      NEW."sla_started_at" := NULL;
      NEW."sla_breaches_at" := NULL;
    ELSE
      NEW."sla_started_at" := coalesce(NEW."sla_started_at", made_at);
      NEW."sla_breaches_at" := NEW."sla_started_at" + make_interval(hours => rule_hours);
    END IF;
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
CREATE TRIGGER "issue_triage_sla" BEFORE INSERT OR UPDATE OF "status", "priority", "project_id", "snoozed_until"
ON "issue" FOR EACH ROW EXECUTE FUNCTION "issue_triage_sla"();

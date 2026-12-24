DROP VIEW "public"."visible_project";--> statement-breakpoint
DROP VIEW "public"."visible_team";--> statement-breakpoint
ALTER TABLE "invitation" DROP CONSTRAINT "invitation_role_check";--> statement-breakpoint
ALTER TABLE "workspace_member" DROP CONSTRAINT "workspace_member_role_check";--> statement-breakpoint
ALTER TABLE "team" ADD COLUMN "access" text DEFAULT 'private' NOT NULL;--> statement-breakpoint
ALTER TABLE "team" ADD COLUMN "parent_id" uuid;--> statement-breakpoint
ALTER TABLE "team" ADD CONSTRAINT "team_parent_fk" FOREIGN KEY ("parent_id","workspace_id") REFERENCES "public"."team"("id","workspace_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "team_parent_id_idx" ON "team" USING btree ("parent_id");--> statement-breakpoint
ALTER TABLE "invitation" ADD CONSTRAINT "invitation_role_check" CHECK ("invitation"."role" in ('owner', 'admin', 'member', 'guest'));--> statement-breakpoint
ALTER TABLE "team" ADD CONSTRAINT "team_access_check" CHECK ("team"."access" in ('public', 'private'));--> statement-breakpoint
ALTER TABLE "team" ADD CONSTRAINT "team_parent_check" CHECK ("team"."parent_id" <> "team"."id");--> statement-breakpoint
ALTER TABLE "workspace_member" ADD CONSTRAINT "workspace_member_role_check" CHECK ("workspace_member"."role" in ('owner', 'admin', 'member', 'guest'));--> statement-breakpoint
CREATE VIEW "public"."visible_project" AS (
-- Owners see every project in their workspace.
SELECT p.id AS project_id, wm.user_id
FROM project p
JOIN workspace_member wm
  ON wm.workspace_id = p.workspace_id
 AND wm.removed_at IS NULL
 AND wm.role = 'owner'

UNION

-- Public: everyone in the team.
SELECT p.id, tm.user_id
FROM project p
JOIN team_member tm ON tm.team_id = p.team_id
JOIN workspace_member wm
  ON wm.workspace_id = p.workspace_id
 AND wm.user_id = tm.user_id
 AND wm.removed_at IS NULL
WHERE p.access = 'public'

UNION

-- Public project of a public team: everyone in the workspace but guests.
SELECT p.id, wm.user_id
FROM project p
JOIN team t ON t.id = p.team_id AND t.access = 'public'
JOIN workspace_member wm
  ON wm.workspace_id = p.workspace_id
 AND wm.removed_at IS NULL
 AND wm.role IN ('owner', 'admin', 'member')
WHERE p.access = 'public'

UNION

-- Private: its project members, who are also in the team.
SELECT p.id, pm.user_id
FROM project p
JOIN project_member pm ON pm.project_id = p.id
JOIN team_member tm ON tm.team_id = p.team_id AND tm.user_id = pm.user_id
JOIN workspace_member wm
  ON wm.workspace_id = p.workspace_id
 AND wm.user_id = pm.user_id
 AND wm.removed_at IS NULL
WHERE p.access = 'private'
);--> statement-breakpoint
CREATE VIEW "public"."visible_team" AS (
SELECT t.id AS team_id, wm.user_id
FROM team t
JOIN workspace_member wm
  ON wm.workspace_id = t.workspace_id AND wm.removed_at IS NULL AND wm.role = 'owner'
UNION
SELECT t.id, tm.user_id
FROM team t
JOIN team_member tm ON tm.team_id = t.id
JOIN workspace_member wm
  ON wm.workspace_id = t.workspace_id AND wm.user_id = tm.user_id AND wm.removed_at IS NULL
UNION
SELECT t.id, wm.user_id
FROM team t
JOIN workspace_member wm
  ON wm.workspace_id = t.workspace_id AND wm.removed_at IS NULL AND wm.role IN ('owner', 'admin', 'member')
WHERE t.access = 'public'
);
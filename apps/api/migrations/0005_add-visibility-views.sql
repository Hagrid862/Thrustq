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
);
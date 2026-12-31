-- Indexes only: the workspace filters of the first sync, the list pages and the export, and the entries that name a
-- cycle. `migrate.ts` locks the tables first (MIGRATION_LOCKS), so writes wait while they are built.
CREATE INDEX "activity_event_cycle_to_idx" ON "activity_event" USING btree (("data"->>'to')) WHERE "activity_event"."kind" in ('cycle_changed', 'cycle_rollover');--> statement-breakpoint
CREATE INDEX "activity_event_cycle_from_idx" ON "activity_event" USING btree (("data"->>'from')) WHERE "activity_event"."kind" in ('cycle_changed', 'cycle_rollover');--> statement-breakpoint
CREATE INDEX "cycle_workspace_id_idx" ON "cycle" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "initiative_project_workspace_id_idx" ON "initiative_project" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "initiative_update_workspace_id_idx" ON "initiative_update" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "issue_relation_workspace_id_idx" ON "issue_relation" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "milestone_workspace_id_idx" ON "milestone" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "project_update_workspace_id_idx" ON "project_update" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "project_update_comment_workspace_id_idx" ON "project_update_comment" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "project_update_reaction_workspace_id_idx" ON "project_update_reaction" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "saved_view_workspace_id_idx" ON "saved_view" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "team_status_workspace_id_idx" ON "team_status" USING btree ("workspace_id");--> statement-breakpoint
-- The expression indexes have no statistics until the table is analyzed.
ANALYZE "activity_event";

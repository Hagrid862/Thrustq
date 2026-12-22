-- Hand-ordered (#608). All of it is one transaction, so every lock is held until the commit. The tables are locked in
-- the order a push writes them (issue, notification, client_mutation_result), and the drop, which blocks reads too, is
-- last.
CREATE INDEX "issue_updated_at_id_idx" ON "issue" USING btree ("updated_at","id");--> statement-breakpoint
CREATE INDEX "issue_created_at_id_idx" ON "issue" USING btree ("created_at","id");--> statement-breakpoint
CREATE INDEX "issue_priority_rank_id_idx" ON "issue" USING btree (array_position(array['urgent','high','medium','low','none']::text[], "priority"),"id");--> statement-breakpoint
CREATE INDEX "issue_due_date_id_idx" ON "issue" USING btree (coalesce("due_date", 'infinity'::date),"id");--> statement-breakpoint
CREATE INDEX "issue_due_date_desc_id_idx" ON "issue" USING btree (coalesce("due_date", '-infinity'::date),"id");--> statement-breakpoint
CREATE INDEX "notification_inbox_idx" ON "notification" USING btree ("user_id","workspace_id",("read_at" is null),"created_at","id");--> statement-breakpoint
CREATE INDEX "client_mutation_result_client_id_user_id_idx" ON "client_mutation_result" USING btree ("client_id","user_id");--> statement-breakpoint
-- The expression indexes have no statistics until the table is analyzed, which autovacuum may not do for a long time.
ANALYZE "issue", "notification";--> statement-breakpoint
DROP INDEX "notification_user_id_created_at_idx";
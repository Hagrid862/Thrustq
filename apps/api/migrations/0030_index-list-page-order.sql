DROP INDEX "notification_user_id_created_at_idx";--> statement-breakpoint
CREATE INDEX "client_mutation_result_client_id_user_id_idx" ON "client_mutation_result" USING btree ("client_id","user_id");--> statement-breakpoint
CREATE INDEX "issue_updated_at_id_idx" ON "issue" USING btree ("updated_at","id");--> statement-breakpoint
CREATE INDEX "issue_created_at_id_idx" ON "issue" USING btree ("created_at","id");--> statement-breakpoint
CREATE INDEX "issue_priority_rank_id_idx" ON "issue" USING btree (array_position(array['urgent','high','medium','low','none']::text[], "priority"),"id");--> statement-breakpoint
CREATE INDEX "issue_due_date_id_idx" ON "issue" USING btree (coalesce("due_date", 'infinity'::date),"id");--> statement-breakpoint
CREATE INDEX "issue_due_date_desc_id_idx" ON "issue" USING btree (coalesce("due_date", '-infinity'::date),"id");--> statement-breakpoint
CREATE INDEX "notification_inbox_idx" ON "notification" USING btree ("user_id","workspace_id",("read_at" is null),"created_at","id");
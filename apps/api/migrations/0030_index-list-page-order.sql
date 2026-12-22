-- Hand-edited (#608). All pending migrations run in one transaction, and writes lock these three tables in more than one
-- order (a keyed API write its stored result first, a push the issue first). So the locks are taken first, all or none.
-- The stored results go first and exclusively: a push reads them before it writes anything, so new writes wait at their
-- first statement, holding nothing, while those under way finish. `issue` and `notification` are then taken without
-- waiting. Reads of those two go on. After 60 seconds of tries the migration fails.
DO $$
DECLARE
  deadline timestamptz := clock_timestamp() + interval '60 seconds';
  previous text := current_setting('lock_timeout');
BEGIN
  LOOP
    BEGIN
      PERFORM set_config('lock_timeout', '500ms', true);
      LOCK TABLE "client_mutation_result" IN ACCESS EXCLUSIVE MODE;
      LOCK TABLE "issue", "notification" IN SHARE MODE NOWAIT;
      EXIT;
    EXCEPTION WHEN lock_not_available THEN
      -- Leaving the block releases what it had locked.
      IF clock_timestamp() > deadline THEN RAISE; END IF;
    END;
    PERFORM pg_sleep(0.05);
  END LOOP;
  PERFORM set_config('lock_timeout', previous, true);
END
$$;--> statement-breakpoint
CREATE INDEX "client_mutation_result_client_id_user_id_idx" ON "client_mutation_result" USING btree ("client_id","user_id");--> statement-breakpoint
CREATE INDEX "issue_updated_at_id_idx" ON "issue" USING btree ("updated_at","id");--> statement-breakpoint
CREATE INDEX "issue_created_at_id_idx" ON "issue" USING btree ("created_at","id");--> statement-breakpoint
CREATE INDEX "issue_priority_rank_id_idx" ON "issue" USING btree (array_position(array['urgent','high','medium','low','none']::text[], "priority"),"id");--> statement-breakpoint
CREATE INDEX "issue_due_date_id_idx" ON "issue" USING btree (coalesce("due_date", 'infinity'::date),"id");--> statement-breakpoint
CREATE INDEX "issue_due_date_desc_id_idx" ON "issue" USING btree (coalesce("due_date", '-infinity'::date),"id");--> statement-breakpoint
CREATE INDEX "notification_inbox_idx" ON "notification" USING btree ("user_id","workspace_id",("read_at" is null),"created_at","id");--> statement-breakpoint
-- The expression indexes have no statistics until the table is analyzed, which autovacuum may not do for a long time.
ANALYZE "issue", "notification";
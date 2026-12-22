-- Hand-edited (#615). The search and `q=` read the folded texts from two new tables instead of folding every text on each
-- request. This migration only creates them, empty, with the triggers that write them: it rewrites no existing table
-- and reads no row. `migrate.ts` fills in the rows that were there before, in short transactions of their own, after
-- this transaction has committed and before the new version takes traffic.
--
-- The folding of the search (`fold` in `@thrustq/shared`: no case, no accents) for the Latin letters. It never decides
-- a rank, it only has to find every issue the ranking could find. `search-text.spec.ts` compares the table with `fold`.
CREATE EXTENSION IF NOT EXISTS pg_trgm;--> statement-breakpoint
CREATE FUNCTION "public"."thrustq_fold"(value text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE
RETURN CASE WHEN value ~ '[^\u0001-\u007f]' THEN translate(lower(value), 'àáâãäåçèéêëìíîïñòóôõöøùúûüýÿāăąćĉċčďđēĕėęěĝğġģĥĩīĭįĵķĺļľłńņňōŏőŕŗřśŝşšţťũūŭůűųŵŷźżžơưǎǐǒǔǖǘǚǜǟǡǧǩǫǭǰǵǹǻǿȁȃȅȇȉȋȍȏȑȓȕȗșțȟȧȩȫȭȯȱȳ', 'aaaaaaceeeeiiiinoooooouuuuyyaaaccccddeeeeegggghiiiijkllllnnnooorrrssssttuuuuuuwyzzzouaiouuuuuaagkoojgnaoaaeeiioorruusthaeooooy') ELSE lower(value) END;--> statement-breakpoint
CREATE TABLE "comment_search" (
	"comment_id" uuid PRIMARY KEY NOT NULL,
	"issue_id" uuid NOT NULL,
	"body" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "issue_search" (
	"issue_id" uuid PRIMARY KEY NOT NULL,
	"title" text NOT NULL,
	"description" text NOT NULL
);
--> statement-breakpoint
-- The long texts are decompressed by every search: lz4 does that several times faster than the default. A server
-- built without lz4 keeps the default.
DO $$
BEGIN
  ALTER TABLE "issue_search" ALTER COLUMN "description" SET COMPRESSION lz4;
  ALTER TABLE "comment_search" ALTER COLUMN "body" SET COMPRESSION lz4;
EXCEPTION WHEN feature_not_supported THEN
  NULL;
END
$$;--> statement-breakpoint
-- The foreign keys and triggers below lock `issue` and `comment` against writes until the transaction commits. All
-- pending migrations share it, and writes lock these tables in more than one order, so the locks are taken as in 0030:
-- the stored results first and exclusively (a push reads them before it writes anything, so new writes wait at their
-- first statement, holding nothing), then both tables without waiting, all or none. Reads of `issue` and `comment` go
-- on. After 60 seconds of tries the migration fails. A failed try releases only what it took itself: when 0030 is
-- pending too, its locks stay held while this waits, and writes can wait with it for those 60 seconds.
DO $$
DECLARE
  deadline timestamptz := clock_timestamp() + interval '60 seconds';
  previous text := current_setting('lock_timeout');
BEGIN
  LOOP
    BEGIN
      PERFORM set_config('lock_timeout', '500ms', true);
      LOCK TABLE "client_mutation_result" IN ACCESS EXCLUSIVE MODE;
      LOCK TABLE "issue", "comment" IN SHARE ROW EXCLUSIVE MODE NOWAIT;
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
ALTER TABLE "comment_search" ADD CONSTRAINT "comment_search_comment_id_comment_id_fk" FOREIGN KEY ("comment_id") REFERENCES "public"."comment"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "issue_search" ADD CONSTRAINT "issue_search_issue_id_issue_id_fk" FOREIGN KEY ("issue_id") REFERENCES "public"."issue"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "comment_search_issue_id_idx" ON "comment_search" USING btree ("issue_id");--> statement-breakpoint
CREATE INDEX "comment_search_body_idx" ON "comment_search" USING gin ("body" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "issue_search_title_idx" ON "issue_search" USING gin ("title" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "issue_search_description_idx" ON "issue_search" USING gin ("description" gin_trgm_ops);--> statement-breakpoint
-- A trigger writes the row in the transaction that writes the text, so the old version of the API, which knows nothing
-- of these tables, keeps them current while it is still serving. A row is written only by who holds the lock of its
-- issue or comment, so the triggers add no lock order of their own.
CREATE FUNCTION "public"."thrustq_issue_search"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO public.issue_search (issue_id, title, description)
  VALUES (NEW.id, public.thrustq_fold(NEW.title), public.thrustq_fold(left(NEW.description, 50000)))
  ON CONFLICT (issue_id) DO UPDATE SET title = excluded.title, description = excluded.description;
  RETURN NULL;
END
$$;--> statement-breakpoint
CREATE TRIGGER "issue_search_insert" AFTER INSERT ON "issue"
FOR EACH ROW EXECUTE FUNCTION "public"."thrustq_issue_search"();--> statement-breakpoint
CREATE TRIGGER "issue_search_update" AFTER UPDATE OF "title", "description" ON "issue"
FOR EACH ROW WHEN (OLD.title IS DISTINCT FROM NEW.title OR OLD.description IS DISTINCT FROM NEW.description)
EXECUTE FUNCTION "public"."thrustq_issue_search"();--> statement-breakpoint
CREATE FUNCTION "public"."thrustq_comment_search"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO public.comment_search (comment_id, issue_id, body)
  VALUES (NEW.id, NEW.issue_id, public.thrustq_fold(NEW.body))
  ON CONFLICT (comment_id) DO UPDATE SET issue_id = excluded.issue_id, body = excluded.body;
  RETURN NULL;
END
$$;--> statement-breakpoint
CREATE TRIGGER "comment_search_insert" AFTER INSERT ON "comment"
FOR EACH ROW EXECUTE FUNCTION "public"."thrustq_comment_search"();--> statement-breakpoint
CREATE TRIGGER "comment_search_update" AFTER UPDATE OF "body", "issue_id" ON "comment"
FOR EACH ROW WHEN (OLD.body IS DISTINCT FROM NEW.body OR OLD.issue_id IS DISTINCT FROM NEW.issue_id)
EXECUTE FUNCTION "public"."thrustq_comment_search"();

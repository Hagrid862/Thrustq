-- Hand-edited (#636). The search gets back an index over the trigrams of its folded texts, kept apart for each
-- workspace: every key in it is a hash of a workspace and a trigram, so looking a word up reads the entries of that
-- workspace only. 0031 no longer makes trigram indexes; a database that applied its earlier form drops them here.
--
-- The rows of the folded texts get their workspace. A trigger fills it on insert, so whatever writes these rows needs no
-- change: the triggers of 0031, the backfill of `migrate.ts` and the API that is still serving. An issue never leaves
-- its workspace. The rows that are there are updated here: on a database upgraded across 0031 in the same run there are
-- none yet.
CREATE EXTENSION IF NOT EXISTS pg_trgm;--> statement-breakpoint
DROP INDEX IF EXISTS "issue_search_title_idx";--> statement-breakpoint
DROP INDEX IF EXISTS "issue_search_description_idx";--> statement-breakpoint
DROP INDEX IF EXISTS "comment_search_body_idx";--> statement-breakpoint
ALTER TABLE "issue_search" ADD COLUMN "workspace_id" uuid;--> statement-breakpoint
ALTER TABLE "comment_search" ADD COLUMN "workspace_id" uuid;--> statement-breakpoint
CREATE FUNCTION "public"."thrustq_search_workspace"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.workspace_id := (SELECT p.workspace_id FROM public.issue i JOIN public.project p ON p.id = i.project_id
    WHERE i.id = NEW.issue_id);
  RETURN NEW;
END
$$;--> statement-breakpoint
CREATE TRIGGER "issue_search_workspace" BEFORE INSERT ON "issue_search"
FOR EACH ROW EXECUTE FUNCTION "public"."thrustq_search_workspace"();--> statement-breakpoint
CREATE TRIGGER "comment_search_workspace" BEFORE INSERT ON "comment_search"
FOR EACH ROW EXECUTE FUNCTION "public"."thrustq_search_workspace"();--> statement-breakpoint
UPDATE "issue_search" AS s SET "workspace_id" = p."workspace_id"
FROM "issue" AS i JOIN "project" AS p ON p."id" = i."project_id" WHERE i."id" = s."issue_id";--> statement-breakpoint
UPDATE "comment_search" AS s SET "workspace_id" = p."workspace_id"
FROM "issue" AS i JOIN "project" AS p ON p."id" = i."project_id" WHERE i."id" = s."issue_id";--> statement-breakpoint
ALTER TABLE "issue_search" ALTER COLUMN "workspace_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "comment_search" ALTER COLUMN "workspace_id" SET NOT NULL;--> statement-breakpoint
-- `thrustq_trigram_keys` gives the keys of a text: its trigrams as `pg_trgm` makes them, each hashed with the workspace.
-- `thrustq_word_keys` gives the keys every text that contains the word has: the trigrams `pg_trgm` takes from the word
-- whatever stands before and after it. Those are the ones it has by itself and also between two letters and between two
-- digits: all inside the word, and those at an end of one of its parts that punctuation closes (`ba ` and `  1` of
-- `ba-1`), not the ones it pads the word's own ends with. A word with no such trigram has no keys, which every text has:
-- the search does not look such a word up. `pg_trgm` may have been
-- installed before, in a schema outside the search path, so it is named with that schema. The bodies are in the SQL
-- standard form (`RETURN`), parsed here: they keep referring to the same functions whatever the search path of the
-- caller (an index build, `pg_restore`), and if the extension is moved to another schema.
DO $do$
DECLARE
  trgm text := (SELECT n.nspname FROM pg_extension e JOIN pg_namespace n ON n.oid = e.extnamespace
    WHERE e.extname = 'pg_trgm');
BEGIN
  EXECUTE format($def$
    CREATE FUNCTION "public"."thrustq_trigram_keys"(workspace uuid, folded text) RETURNS bigint[]
    LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE COST 1000
    RETURN ARRAY(SELECT pg_catalog.hashtextextended(trigram, pg_catalog.uuid_hash_extended(workspace, 0))
      FROM pg_catalog.unnest(%1$I.show_trgm(folded)) AS trigram)
  $def$, trgm);
  EXECUTE format($def$
    CREATE FUNCTION "public"."thrustq_word_keys"(workspace uuid, word text) RETURNS bigint[]
    LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE
    RETURN ARRAY(SELECT pg_catalog.hashtextextended(own.trigram, pg_catalog.uuid_hash_extended(workspace, 0))
      FROM (
        SELECT pg_catalog.unnest(%1$I.show_trgm(word))
        INTERSECT SELECT pg_catalog.unnest(%1$I.show_trgm(pg_catalog.concat('a', word, 'a')))
        INTERSECT SELECT pg_catalog.unnest(%1$I.show_trgm(pg_catalog.concat('0', word, '0')))
      ) AS own(trigram))
  $def$, trgm);
END
$do$;--> statement-breakpoint
CREATE INDEX "issue_search_title_idx" ON "issue_search" USING gin ("public"."thrustq_trigram_keys"("workspace_id", "title"));--> statement-breakpoint
CREATE INDEX "issue_search_description_idx" ON "issue_search" USING gin ("public"."thrustq_trigram_keys"("workspace_id", "description"));--> statement-breakpoint
CREATE INDEX "comment_search_body_idx" ON "comment_search" USING gin ("public"."thrustq_trigram_keys"("workspace_id", "body"));--> statement-breakpoint
-- No statistics of the keys: a probe has one index to use whatever the texts are, and `analyze` would make the keys of
-- every row of its sample again, which takes seconds.
ALTER INDEX "issue_search_title_idx" ALTER COLUMN 1 SET STATISTICS 0;--> statement-breakpoint
ALTER INDEX "issue_search_description_idx" ALTER COLUMN 1 SET STATISTICS 0;--> statement-breakpoint
ALTER INDEX "comment_search_body_idx" ALTER COLUMN 1 SET STATISTICS 0;

ALTER TABLE "attachment" ADD COLUMN "blob_id" uuid;--> statement-breakpoint
ALTER TABLE "attachment" ADD COLUMN "linked_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "attachment_blob_id_idx" ON "attachment" USING btree ("blob_id") WHERE "attachment"."blob_id" is not null;--> statement-breakpoint
CREATE INDEX "attachment_unlinked_idx" ON "attachment" USING btree ("created_at") WHERE "attachment"."linked_at" is null;--> statement-breakpoint
-- Hand-written from here. The files there are already count as linked: the cleanup of never linked uploads is for
-- what is added from now on, not for a file whose link was taken out long ago.
UPDATE "attachment" SET "linked_at" = "created_at";--> statement-breakpoint
-- A copy (a duplicate's file) names another row's bytes: they are released with the last row that names them. Rows that
-- share bytes take turns, so two deleted at once can't both find the other still there.
CREATE OR REPLACE FUNCTION "attachment_release"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
	"bytes" uuid := coalesce(OLD."blob_id", OLD."id");
BEGIN
	IF OLD."blob_id" IS NOT NULL OR EXISTS (SELECT 1 FROM "attachment" WHERE "blob_id" = "bytes") THEN
		PERFORM pg_advisory_xact_lock(hashtextextended('attachment_blob:' || "bytes"::text, 0));
		-- A row with that id that names other bytes (a copy's id is the client's choice) keeps nothing of these.
		IF EXISTS (SELECT 1 FROM "attachment" WHERE ("id" = "bytes" AND "blob_id" IS NULL) OR "blob_id" = "bytes") THEN
			RETURN NULL;
		END IF;
	END IF;
	IF OLD."storage" = 'database' THEN
		DELETE FROM "attachment_blob" WHERE "id" = "bytes";
	ELSE
		INSERT INTO "attachment_trash" ("id", "storage", "created_at") VALUES ("bytes", OLD."storage", 'epoch')
		ON CONFLICT ("id") DO NOTHING;
	END IF;
	RETURN NULL;
END;
$$;

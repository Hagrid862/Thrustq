CREATE TABLE "attachment" (
	"id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"issue_id" uuid,
	"uploader_id" uuid NOT NULL,
	"name" text NOT NULL,
	"content_type" text NOT NULL,
	"size" integer NOT NULL,
	"storage" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "attachment_name_check" CHECK (char_length("attachment"."name") between 1 and 255),
	CONSTRAINT "attachment_content_type_check" CHECK ("attachment"."content_type" in ('image/png', 'image/jpeg', 'image/gif', 'image/webp', 'application/octet-stream')),
	CONSTRAINT "attachment_size_check" CHECK ("attachment"."size" between 1 and 10485760),
	CONSTRAINT "attachment_storage_check" CHECK ("attachment"."storage" in ('database', 's3'))
);
--> statement-breakpoint
CREATE TABLE "attachment_blob" (
	"id" uuid PRIMARY KEY NOT NULL,
	"data" "bytea" NOT NULL,
	CONSTRAINT "attachment_blob_size_check" CHECK (octet_length("attachment_blob"."data") <= 10485760)
);
--> statement-breakpoint
CREATE TABLE "attachment_trash" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"storage" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "attachment_trash_storage_check" CHECK ("attachment_trash"."storage" in ('database', 's3'))
);
--> statement-breakpoint
ALTER TABLE "attachment" ADD CONSTRAINT "attachment_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attachment" ADD CONSTRAINT "attachment_issue_id_issue_id_fk" FOREIGN KEY ("issue_id") REFERENCES "public"."issue"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attachment" ADD CONSTRAINT "attachment_uploader_id_user_id_fk" FOREIGN KEY ("uploader_id") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "attachment_workspace_id_idx" ON "attachment" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "attachment_issue_id_idx" ON "attachment" USING btree ("issue_id");--> statement-breakpoint
CREATE INDEX "attachment_unclaimed_idx" ON "attachment" USING btree ("created_at") WHERE "attachment"."issue_id" is null;--> statement-breakpoint
-- A deleted attachment releases its bytes, whatever deleted it: the row itself, its issue (cascade) or its workspace.
-- Bytes in the database go at once; those in a bucket are noted for the cleanup, which can reach the bucket.
CREATE FUNCTION "attachment_release"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
	IF OLD."storage" = 'database' THEN
		DELETE FROM "attachment_blob" WHERE "id" = OLD."id";
	ELSE
		INSERT INTO "attachment_trash" ("id", "storage", "created_at") VALUES (OLD."id", OLD."storage", 'epoch')
		ON CONFLICT ("id") DO NOTHING;
	END IF;
	RETURN NULL;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "attachment_release" AFTER DELETE ON "attachment" FOR EACH ROW EXECUTE FUNCTION "attachment_release"();

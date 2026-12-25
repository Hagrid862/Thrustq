ALTER TABLE "invitation" ADD COLUMN "excluded_user_ids" uuid[] DEFAULT '{}' NOT NULL;--> statement-breakpoint
-- The pending links made before the removal of someone who is still out stay closed to them.
UPDATE "invitation" SET "excluded_user_ids" = "former"."user_ids"
FROM (
  SELECT "i"."id", array_agg("m"."user_id") AS "user_ids"
  FROM "invitation" "i"
  JOIN "workspace_member" "m" ON "m"."workspace_id" = "i"."workspace_id" AND "m"."removed_at" >= "i"."created_at"
  WHERE "i"."kind" = 'link' AND "i"."accepted_at" IS NULL AND "i"."revoked_at" IS NULL
  GROUP BY "i"."id"
) AS "former"
WHERE "invitation"."id" = "former"."id";

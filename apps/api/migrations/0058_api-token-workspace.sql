ALTER TABLE "api_token" ADD COLUMN "workspace_id" uuid;--> statement-breakpoint
-- A token from before there could be several workspaces per person (#716) reaches the one its owner was in: each was in
-- at most one. An owner in none gets a token that reaches none.
UPDATE "api_token" SET "workspace_id" = (SELECT "m"."workspace_id" FROM "workspace_member" "m" WHERE "m"."user_id" = "api_token"."user_id" AND "m"."removed_at" IS NULL ORDER BY "m"."created_at", "m"."id" LIMIT 1);--> statement-breakpoint
ALTER TABLE "api_token" ADD CONSTRAINT "api_token_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "api_token_workspace_id_idx" ON "api_token" USING btree ("workspace_id");
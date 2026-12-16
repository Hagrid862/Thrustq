ALTER TABLE "saved_view" ADD COLUMN "shared_with_team_id" uuid;--> statement-breakpoint
ALTER TABLE "saved_view" ADD CONSTRAINT "saved_view_shared_with_team_id_team_id_fk" FOREIGN KEY ("shared_with_team_id") REFERENCES "public"."team"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "saved_view_shared_with_team_id_idx" ON "saved_view" USING btree ("shared_with_team_id") WHERE "saved_view"."shared_with_team_id" is not null;--> statement-breakpoint
ALTER TABLE "saved_view" ADD CONSTRAINT "saved_view_shared_with_team_check" CHECK ("saved_view"."shared_with_team_id" is null
        or ("saved_view"."scope" = 'project')
        or ("saved_view"."scope" = 'team' and "saved_view"."shared_with_team_id" = "saved_view"."team_id"));
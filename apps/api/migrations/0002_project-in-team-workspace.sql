-- Reordered by hand: the unique constraint must exist before the foreign key that references it.
ALTER TABLE "team" ADD CONSTRAINT "team_id_workspace_id_unique" UNIQUE("id","workspace_id");--> statement-breakpoint
ALTER TABLE "project" DROP CONSTRAINT "project_team_id_team_id_fk";
--> statement-breakpoint
ALTER TABLE "project" ADD CONSTRAINT "project_team_fk" FOREIGN KEY ("team_id","workspace_id") REFERENCES "public"."team"("id","workspace_id") ON DELETE restrict ON UPDATE no action;

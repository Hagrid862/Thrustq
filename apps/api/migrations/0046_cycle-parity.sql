ALTER TABLE "team" DROP CONSTRAINT "team_cycle_length_weeks_check";--> statement-breakpoint
ALTER TABLE "cycle" ADD COLUMN "description" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "cycle" ADD COLUMN "dates_manual" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "team" ADD COLUMN "cycle_cooldown_weeks" smallint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "team" ADD COLUMN "cycle_auto_add" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "cycle" ADD CONSTRAINT "cycle_description_check" CHECK (char_length("cycle"."description") <= 100000);--> statement-breakpoint
ALTER TABLE "team" ADD CONSTRAINT "team_cycle_cooldown_weeks_check" CHECK ("team"."cycle_cooldown_weeks" between 0 and 4);--> statement-breakpoint
ALTER TABLE "team" ADD CONSTRAINT "team_cycle_length_weeks_check" CHECK ("team"."cycle_length_weeks" between 1 and 8);
ALTER TABLE "label" ADD COLUMN "description" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "label" ADD COLUMN "parent_id" uuid;--> statement-breakpoint
ALTER TABLE "label" ADD COLUMN "is_group" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "label" ADD CONSTRAINT "label_parent_id_label_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."label"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "label_parent_id_idx" ON "label" USING btree ("parent_id") WHERE "label"."parent_id" is not null;--> statement-breakpoint
ALTER TABLE "label" ADD CONSTRAINT "label_description_check" CHECK (char_length("label"."description") <= 255);--> statement-breakpoint
ALTER TABLE "label" ADD CONSTRAINT "label_group_check" CHECK (not ("label"."is_group" and "label"."parent_id" is not null));
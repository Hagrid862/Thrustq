CREATE TABLE "picture" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"content_type" text NOT NULL,
	"data" "bytea" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "picture_content_type_check" CHECK ("picture"."content_type" in ('image/png', 'image/jpeg', 'image/webp')),
	CONSTRAINT "picture_size_check" CHECK (octet_length("picture"."data") <= 524288)
);
--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "avatar_id" uuid;--> statement-breakpoint
ALTER TABLE "workspace" ADD COLUMN "logo_id" uuid;--> statement-breakpoint
ALTER TABLE "user" ADD CONSTRAINT "user_avatar_id_picture_id_fk" FOREIGN KEY ("avatar_id") REFERENCES "public"."picture"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace" ADD CONSTRAINT "workspace_logo_id_picture_id_fk" FOREIGN KEY ("logo_id") REFERENCES "public"."picture"("id") ON DELETE set null ON UPDATE no action;
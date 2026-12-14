CREATE TABLE "api_token" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"user_id" uuid NOT NULL,
	"name" text NOT NULL,
	"token_hash" "bytea" NOT NULL,
	"scope" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"last_used_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "api_token_token_hash_unique" UNIQUE("token_hash"),
	CONSTRAINT "api_token_token_hash_check" CHECK (octet_length("api_token"."token_hash") = 32),
	CONSTRAINT "api_token_scope_check" CHECK ("api_token"."scope" in ('read', 'read_write')),
	CONSTRAINT "api_token_name_check" CHECK (char_length("api_token"."name") > 0 and char_length("api_token"."name") <= 80),
	CONSTRAINT "api_token_expires_at_check" CHECK ("api_token"."expires_at" > "api_token"."created_at" and "api_token"."expires_at" <= "api_token"."created_at" + interval '366 days')
);
--> statement-breakpoint
ALTER TABLE "api_token" ADD CONSTRAINT "api_token_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "api_token_user_id_idx" ON "api_token" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "api_token_expires_at_idx" ON "api_token" USING btree ("expires_at");
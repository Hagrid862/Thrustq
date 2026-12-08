CREATE TABLE "sign_in_request" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"email" text NOT NULL,
	"token_hash" "bytea" NOT NULL,
	"code_hmac" "bytea" NOT NULL,
	"redirect_path" text,
	"attempts" smallint DEFAULT 0 NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"consumed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sign_in_request_token_hash_unique" UNIQUE("token_hash"),
	CONSTRAINT "sign_in_request_attempts_check" CHECK ("sign_in_request"."attempts" >= 0)
);
--> statement-breakpoint
CREATE INDEX "sign_in_request_email_idx" ON "sign_in_request" USING btree ("email");
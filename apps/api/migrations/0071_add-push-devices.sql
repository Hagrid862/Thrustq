CREATE TABLE "push_device" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"user_id" uuid NOT NULL,
	"api_token_id" uuid NOT NULL,
	"platform" text NOT NULL,
	"token" text NOT NULL,
	"apns_environment" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "push_device_token_unique" UNIQUE("token"),
	CONSTRAINT "push_device_token_check" CHECK (char_length("push_device"."token") <= 4096),
	CONSTRAINT "push_device_platform_check" CHECK ("push_device"."platform" in ('ios', 'android')),
	CONSTRAINT "push_device_apns_environment_check" CHECK ("push_device"."apns_environment" in ('development', 'production')),
	CONSTRAINT "push_device_environment_platform_check" CHECK (("push_device"."platform" = 'ios') = ("push_device"."apns_environment" is not null))
);
--> statement-breakpoint
ALTER TABLE "push_device" ADD CONSTRAINT "push_device_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "push_device" ADD CONSTRAINT "push_device_api_token_id_api_token_id_fk" FOREIGN KEY ("api_token_id") REFERENCES "public"."api_token"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "push_device_user_id_idx" ON "push_device" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "push_device_api_token_id_idx" ON "push_device" USING btree ("api_token_id");
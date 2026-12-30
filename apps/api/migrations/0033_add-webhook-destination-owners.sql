ALTER TABLE "webhook" ADD COLUMN "url_set_by" uuid;--> statement-breakpoint
ALTER TABLE "webhook" ADD COLUMN "secret_set_by" uuid;--> statement-breakpoint
ALTER TABLE "webhook" ADD CONSTRAINT "webhook_url_set_by_user_id_fk" FOREIGN KEY ("url_set_by") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "webhook" ADD CONSTRAINT "webhook_secret_set_by_user_id_fk" FOREIGN KEY ("secret_set_by") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
-- Hand-written: a webhook made before this recorded nobody. Its maker answers for the address and the secret.
UPDATE "webhook" SET "url_set_by" = "created_by", "secret_set_by" = "created_by";

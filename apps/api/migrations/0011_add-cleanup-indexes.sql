CREATE INDEX "client_mutation_result_created_at_idx" ON "client_mutation_result" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "session_expires_at_idx" ON "session" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "sign_in_request_expires_at_idx" ON "sign_in_request" USING btree ("expires_at");
-- The client id of API writes is now a UUID v8 shaped hash (issue-api/idempotency.ts). The stored results of API writes
-- are copied under it, so a retry with the same Idempotency-Key still meets its first answer. They are the rows whose
-- client id is the former v7 shaped hash of their own person; the new id differs from it only in the version digit.
-- The former rows stay: the API that is still serving while this is applied reads them. The cleanup job removes them
-- with the other results (`created_at` is kept).
INSERT INTO "client_mutation_result" ("client_id", "mutation_id", "user_id", "name", "outcome", "result", "created_at")
SELECT overlay(r."client_id"::text placing '8' from 15 for 1)::uuid, r."mutation_id", r."user_id", r."name", r."outcome", r."result", r."created_at"
FROM "client_mutation_result" AS r
JOIN (
  SELECT p."user_id", sha256(convert_to('thrustq-api-client', 'UTF8') || '\x00'::bytea || convert_to(p."user_id"::text, 'UTF8')) AS digest
  FROM (SELECT DISTINCT "user_id" FROM "client_mutation_result") AS p
) AS h ON r."user_id" = h."user_id"
WHERE r."client_id" = encode(
    substring(
      set_byte(set_byte(h.digest, 6, (get_byte(h.digest, 6) & 15) | 112), 8, (get_byte(h.digest, 8) & 63) | 128)
      from 1 for 16
    ),
    'hex'
  )::uuid
ON CONFLICT DO NOTHING;

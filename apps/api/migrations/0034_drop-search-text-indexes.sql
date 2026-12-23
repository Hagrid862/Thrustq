-- Hand-edited (#636). The search reads the texts of the issues its caller sees, by their keys, so what it costs does
-- not follow what other workspaces hold: the trigram indexes, which hold every workspace's texts, are not used any
-- more. 0031 no longer makes them. A database that applied its earlier form drops them here; on any other this does
-- nothing. The `pg_trgm` extension, where that form installed it, stays. Dropping an index reads no row.
-- `issue_search` first: a write of an issue and its comments writes the two tables in that order.
DROP INDEX IF EXISTS "issue_search_title_idx";--> statement-breakpoint
DROP INDEX IF EXISTS "issue_search_description_idx";--> statement-breakpoint
DROP INDEX IF EXISTS "comment_search_body_idx";

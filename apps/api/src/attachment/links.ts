import { sql } from 'drizzle-orm';
import { type Client, isAnyUuid } from '../database/database.js';
import { attachment } from '../database/schema.js';

/** #776: how long an upload that no text has linked to is kept. A draft that holds its link may wait this long. */
export const UNLINKED_ATTACHMENT_RETENTION_DAYS = 30;

/** Copies of texts that are read in their own tables. */
const DERIVED = ['issue_search', 'comment_search'];

/**
 * Which of these files a text links to. It reads every text and JSON column the database has, asking the database which
 * those are, so a text added by a later feature counts without being listed anywhere: a file is never removed for a
 * link nobody looked for.
 */
export async function linkedAttachmentIds(client: Client, ids: readonly string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const { rows: columns } = await client.execute<{ table: string; column: string }>(sql`
    select c.table_name as "table", c.column_name as "column"
    from information_schema.columns c
    join information_schema.tables t using (table_schema, table_name)
    where c.table_schema = current_schema() and t.table_type = 'BASE TABLE'
      and c.data_type in ('text', 'character varying', 'json', 'jsonb', 'ARRAY')
      and c.table_name not like 'attachment%'`);
  const texts = columns
    .filter(({ table }) => !DERIVED.includes(table))
    .map(
      ({ table, column }) =>
        sql`select ${sql.identifier(column)}::text as body from ${sql.identifier(table)}
          where ${sql.identifier(column)}::text ilike '%/api/attachments/%'`,
    );
  const { rows } = await client.execute<{ id: string }>(sql`
    select distinct lower(found[1]) as id
    from (${sql.join(texts, sql` union all `)}) as texts,
      regexp_matches(texts.body, '/api/attachments/([0-9a-f-]{36})', 'gi') as found
    where lower(found[1]) = any(${sql.param([...ids])}::text[])`);
  return new Set(rows.map((row) => row.id));
}

/**
 * Marks the files a text links to by now, and removes those no text ever did, after
 * `UNLINKED_ATTACHMENT_RETENTION_DAYS`. A file whose link was taken out later stays: somebody may put it back, and an
 * owner sees it in the list of files. Returns how many went.
 */
export async function sweepUnlinkedAttachments(client: Client): Promise<number> {
  const waiting = await client.execute<{ id: string }>(
    sql`select id from ${attachment} where linked_at is null and num_nonnulls(issue_id, document_id) = 1`,
  );
  if (waiting.rows.length === 0) return 0;
  const ids = waiting.rows.map((row) => row.id);
  const linked = await linkedAttachmentIds(client, ids);
  if (linked.size > 0) {
    await client.execute(
      sql`update ${attachment} set linked_at = now() where ${isAnyUuid(attachment.id, [...linked])}`,
    );
  }
  const unlinked = ids.filter((id) => !linked.has(id));
  if (unlinked.length === 0) return 0;
  // Nothing of an archived project changes.
  const removed = await client.execute(sql`
    delete from ${attachment} where ${isAnyUuid(attachment.id, unlinked)}
      and created_at <= now() - make_interval(days => ${UNLINKED_ATTACHMENT_RETENTION_DAYS})
      and not exists (
        select 1 from issue i join project p on p.id = i.project_id
        where i.id = ${attachment.issueId} and p.archived_at is not null
      )
      and not exists (
        select 1 from document d join project p on p.id = d.project_id
        where d.id = ${attachment.documentId} and p.archived_at is not null
      )`);
  return removed.rowCount ?? 0;
}

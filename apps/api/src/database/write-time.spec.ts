import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// The rule (data-model.md, "Order of an issue's Activity"): a comment, an Activity entry and a notification are stamped
// with the transaction's write time. Drizzle adds it to its own inserts (`schema.ts`); an `insert` written in SQL has
// to name `writeTime`, or the row sorts by the start of its transaction and the webhooks can miss an Activity entry.

const SQL_INSERT =
  /\binsert\s+into\s+(?:\$\{(?:activityEvent|comment|notification)\}|(?:"?public"?\.)?"?(?:activity_event|comment|notification)\b)[^`]*/gi;

const src = fileURLToPath(new URL('..', import.meta.url));

/** The API's own code: not the specs, nor the helpers only they use. */
function files(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return entry.name === 'test' ? [] : files(path);
    return entry.name.endsWith('.ts') && !entry.name.endsWith('.spec.ts') ? [path] : [];
  });
}

const inserts = () =>
  files(src).flatMap((path) =>
    (readFileSync(path, 'utf8').match(SQL_INSERT) ?? []).map((statement) => ({
      file: relative(src, path).split('\\').join('/'),
      statement,
    })),
  );

describe('the write time', () => {
  it('is named by every SQL insert of a comment, an Activity entry or a notification', () => {
    const offenders = inserts()
      .filter(({ statement }) => !/\$\{writeTime\}/.test(statement))
      .map(({ file }) => file);
    expect(offenders, 'Insert `created_at` as `writeTime` from database/schema.ts').toEqual([]);
  });

  it('is still looked for where such inserts are', () => {
    expect(inserts().map(({ file }) => file)).toEqual(
      expect.arrayContaining(['sync/handlers/lost-access.ts', 'sync/handlers/notify.ts']),
    );
  });
});

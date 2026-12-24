// The value types of the sync protocol (docs/architecture/sync-protocol.md#conventions).
// Request schemas are strict (unknown keys are refused); response schemas ignore unknown keys.
import { z } from 'zod';
import { ISSUE_TITLE_MAX_LENGTH, LABEL_DESCRIPTION_MAX_LENGTH, MARKDOWN_MAX_LENGTH } from '../issue.js';
import { nameSchema } from '../organization.js';
import { codePointLength, lengthBetween } from '../text.js';

export { codePointLength };

/** Canonical lowercase form, 36 characters. Uppercase is refused. */
export const uuidSchema = z
  .string()
  .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/, 'Not a uuid');

/** A `uuid` with version 7 and the RFC 9562 variant. Every ID a client makes is one. */
export const uuid7Schema = z
  .string()
  .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/, 'Not a uuid v7');

/** RFC 3339 in UTC with `Z` and exactly three fractional digits: `2026-12-08T09:00:00.000Z`. */
export const timestampSchema = z.iso.datetime({ precision: 3 });

/** `YYYY-MM-DD`, no time zone. From year 1: PostgreSQL's `date` has no year 0000. */
export const dateSchema = z.iso.date().refine((value) => !value.startsWith('0000'), 'The year must be 0001 or later');

/** Opaque. A client stores it and sends it back unchanged. */
export const cursorSchema = z.string();

/** Workspace, team, project, label, saved view and person names. Stored trimmed. */
export const syncNameSchema = nameSchema;

/** Label descriptions. Stored trimmed, may be empty. */
export const labelDescriptionSchema = lengthBetween(z.string().trim(), 0, LABEL_DESCRIPTION_MAX_LENGTH);

/** Issue titles. Stored trimmed. */
export const titleSchema = lengthBetween(z.string().trim(), 1, ISSUE_TITLE_MAX_LENGTH);

/** Descriptions. Markdown, not trimmed, may be empty. */
export const textSchema = lengthBetween(z.string(), 0, MARKDOWN_MAX_LENGTH);

/** Comment bodies. Markdown, not trimmed, not empty after trimming. */
export const bodySchema = lengthBetween(z.string(), 1, MARKDOWN_MAX_LENGTH).refine((value) => value.trim().length > 0, {
  message: 'Too small',
});

export const savedViewScopeSchema = z.enum(['project', 'team', 'my_issues']);
export const savedViewLayoutSchema = z.enum(['list', 'board']);
export type SavedViewScope = z.infer<typeof savedViewScopeSchema>;
export type SavedViewLayout = z.infer<typeof savedViewLayoutSchema>;

/** No value twice. */
export function isUnique(values: readonly unknown[]): boolean {
  return new Set(values).size === values.length;
}

/** An array argument: unique, at most `max` entries (100, or 500 for `member_ids`). */
export function uniqueList<T extends z.ZodType>(item: T, max = 100) {
  return z.array(item).max(max).refine(isUnique, 'Must be unique');
}

// The value types of the sync protocol (docs/architecture/sync-protocol.md#conventions).
// Request schemas are strict (unknown keys are refused); response schemas ignore unknown keys.
import { z } from 'zod';

/** Lengths count Unicode code points, so every language counts the same way. */
export function codePointLength(value: string): number {
  let length = 0;
  for (const _ of value) length++;
  return length;
}

/**
 * A string of `min` to `max` code points. zod's own `.min()`/`.max()` count UTF-16 units, which would refuse 80
 * emoji in a name. The limits are also written into the JSON Schema, where lengths count code points too.
 */
function lengthBetween<T extends z.ZodString>(schema: T, min: number, max: number) {
  return schema
    .refine((value) => codePointLength(value) >= min, { message: 'Too small', abort: true })
    .refine((value) => codePointLength(value) <= max, { message: 'Too big' })
    .meta({ minLength: min, maxLength: max });
}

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

/** `YYYY-MM-DD`, no time zone. */
export const dateSchema = z.iso.date();

/** Opaque. A client stores it and sends it back unchanged. */
export const cursorSchema = z.string();

/** Workspace, team, project, label, saved view and person names. Stored trimmed. */
export const nameSchema = lengthBetween(z.string().trim(), 1, 80);

/** Issue titles. Stored trimmed. */
export const titleSchema = lengthBetween(z.string().trim(), 1, 255);

/** Descriptions. Markdown, not trimmed, may be empty. */
export const textSchema = lengthBetween(z.string(), 0, 100_000);

/** Comment bodies. Markdown, not trimmed, not empty after trimming. */
export const bodySchema = lengthBetween(z.string(), 1, 100_000).refine((value) => value.trim().length > 0, {
  message: 'Too small',
});

export const issuePrioritySchema = z.enum(['urgent', 'high', 'medium', 'low', 'none']);
export type IssuePriority = z.infer<typeof issuePrioritySchema>;

/** The five `label/*` design tokens. */
export const labelColorSchema = z.enum(['red', 'blue', 'purple', 'orange', 'green']);
export type LabelColor = z.infer<typeof labelColorSchema>;

export const projectPrefixSchema = z.string().regex(/^[A-Z]{2,5}$/, 'Two to five capital letters');

export const projectAccessSchema = z.enum(['public', 'private']);
export type ProjectAccess = z.infer<typeof projectAccessSchema>;

export const workspaceRoleSchema = z.enum(['owner', 'member']);
export type WorkspaceRole = z.infer<typeof workspaceRoleSchema>;

export const savedViewScopeSchema = z.enum(['project', 'team', 'my_issues']);
export const savedViewLayoutSchema = z.enum(['list', 'board']);

/** No value twice. */
export function isUnique(values: readonly unknown[]): boolean {
  return new Set(values).size === values.length;
}

/** An array argument: unique, at most `max` entries (100, or 500 for `member_ids`). */
export function uniqueList<T extends z.ZodType>(item: T, max = 100) {
  return z.array(item).max(max).refine(isUnique, 'Must be unique');
}

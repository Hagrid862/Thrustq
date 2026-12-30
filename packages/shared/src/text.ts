/// <reference lib="es2024.string" />
// The rules every text value shares (docs/architecture/sync-protocol.md#conventions).
import type { z } from 'zod';

/** Lengths count Unicode code points, as `char_length` does in the database checks. */
export function codePointLength(value: string): number {
  let length = 0;
  for (const _ of value) length++;
  return length;
}

/** PostgreSQL's `text` can't hold U+0000, and a lone surrogate has no UTF-8 form. */
export function isStorableText(value: string): boolean {
  return value.isWellFormed() && !value.includes('\u0000');
}

/**
 * A storable string of `min` to `max` code points. zod's own `.min()`/`.max()` count UTF-16 units, which would
 * refuse 80 emoji in a name. The limits are also written into the JSON Schema, where lengths count code points too.
 */
export function lengthBetween<T extends z.ZodString>(schema: T, min: number, max: number) {
  return schema
    .refine(isStorableText, 'Must be Unicode text without U+0000')
    .refine((value) => codePointLength(value) >= min, { message: 'Too small', abort: true })
    .refine((value) => codePointLength(value) <= max, { message: 'Too big' })
    .meta({ minLength: min, maxLength: max });
}

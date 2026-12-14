import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  bodySchema,
  codePointLength,
  syncNameSchema,
  textSchema,
  timestampSchema,
  titleSchema,
  uniqueList,
  uuid7Schema,
  uuidSchema,
} from './types.js';

const ok = (schema: z.ZodType, value: unknown) => schema.safeParse(value).success;

describe('sync value types', () => {
  it('accept only canonical lowercase UUIDs', () => {
    expect(ok(uuidSchema, '01939000-0000-7000-8000-0000000000a1')).toBe(true);
    expect(ok(uuidSchema, '01939000-0000-7000-8000-0000000000A1')).toBe(false);
    expect(ok(uuidSchema, '019390000000700080000000000000a1')).toBe(false);
  });

  it('accept as UUID v7 only version 7 with the RFC 9562 variant', () => {
    expect(ok(uuid7Schema, '0193a000-0000-7000-8000-000000000101')).toBe(true);
    expect(ok(uuid7Schema, '0193a000-0000-4000-8000-000000000101')).toBe(false);
    expect(ok(uuid7Schema, '0193a000-0000-7000-c000-000000000101')).toBe(false);
  });

  it('accept timestamps in UTC with exactly three fractional digits', () => {
    expect(ok(timestampSchema, '2026-12-08T09:00:00.000Z')).toBe(true);
    expect(ok(timestampSchema, '2026-12-08T09:00:00Z')).toBe(false);
    expect(ok(timestampSchema, '2026-12-08T09:00:00.000000Z')).toBe(false);
    expect(ok(timestampSchema, '2026-12-08T10:00:00.000+01:00')).toBe(false);
  });

  it('count code points, not UTF-16 units', () => {
    expect(codePointLength('😀')).toBe(1);
    expect(ok(syncNameSchema, '😀'.repeat(80))).toBe(true);
    expect(ok(syncNameSchema, '😀'.repeat(81))).toBe(false);
    expect(ok(titleSchema, 'é'.repeat(255))).toBe(true);
  });

  it('trim names and titles before checking them', () => {
    expect(syncNameSchema.parse('  Web  ')).toBe('Web');
    expect(ok(syncNameSchema, '   ')).toBe(false);
    expect(ok(titleSchema, ` ${'a'.repeat(255)} `)).toBe(true);
  });

  it('keep text and bodies as written', () => {
    expect(textSchema.parse('')).toBe('');
    expect(textSchema.parse('  indented\n')).toBe('  indented\n');
    expect(bodySchema.parse(' Same here. ')).toBe(' Same here. ');
    expect(ok(bodySchema, ' \n ')).toBe(false);
    expect(ok(textSchema, 'a'.repeat(100_001))).toBe(false);
  });

  it('refuse U+0000 and lone surrogates, which the database cannot store', () => {
    for (const schema of [syncNameSchema, titleSchema, textSchema, bodySchema]) {
      for (const value of ['a\u0000b', '\u0000', 'a\ud800', '\udc00a', '\ude00\ud83d']) {
        expect(ok(schema, value)).toBe(false);
      }
      expect(ok(schema, 'a \ud83d\ude00 \ufffd')).toBe(true);
    }
  });

  it('write the code point limits into the JSON Schema', () => {
    expect(z.toJSONSchema(syncNameSchema)).toMatchObject({ type: 'string', minLength: 1, maxLength: 80 });
  });

  it('refuse duplicates and long lists in array arguments', () => {
    const ids = uniqueList(uuidSchema);
    const id = '01939000-0000-7000-8000-0000000000a1';
    expect(ok(ids, [id])).toBe(true);
    expect(ok(ids, [id, id])).toBe(false);
    expect(ok(uniqueList(z.int(), 2), [1, 2, 3])).toBe(false);
  });
});

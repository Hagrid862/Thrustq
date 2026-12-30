import { gunzipSync } from 'node:zlib';
import { type PullResponse, pullLinesReader } from '@thrustq/shared';
import { describe, expect, it, vi } from 'vitest';
import { type PullBodyFormat, PullBodyWriter } from './pull-body.js';

type Changes = PullResponse & { type: 'changes' };

const answer = (count: number): Changes => ({
  type: 'changes',
  cursor: '42',
  purge: { teams: [], projects: [] },
  bootstrap: { workspace: true, teams: [], projects: [] },
  changes: Array.from({ length: count }, (_, index) => ({
    entity: 'comment',
    id: `01939000-0000-7000-8000-${String(index).padStart(12, '0')}`,
    op: 'delete',
  })),
});

/** The bytes of `response`, given to the writer 1,000 changes at a time. */
async function written(response: Changes, format: PullBodyFormat, gzip: boolean) {
  const chunks: Buffer[] = [];
  const writer = new PullBodyWriter((chunk) => chunks.push(chunk), { format, gzip });
  const { changes, ...head } = response;
  await writer.head(head);
  for (let from = 0; from < changes.length; from += 1000)
    await writer.changes(changes.slice(from, from + 1000).map((change) => JSON.stringify(change)));
  await writer.end();
  const bytes = Buffer.concat(chunks);
  expect(writer.length).toBe(bytes.length);
  return (gzip ? gunzipSync(bytes) : bytes).toString();
}

function read(lines: string) {
  const reader = pullLinesReader();
  for (const line of lines.split('\n')) if (line !== '') reader.line(line);
  return reader.response();
}

describe('a first sync as bytes', () => {
  // The last is over one part of 256 kB.
  const sizes = [0, 1, 1000, 5000];

  it.each(sizes)('as JSON is the text of the whole response: %i changes', async (count) => {
    for (const gzip of [false, true]) {
      expect(await written(answer(count), 'json', gzip)).toBe(JSON.stringify(answer(count)));
    }
  });

  it.each(sizes)('as lines reads back as the response: %i changes', async (count) => {
    for (const gzip of [false, true]) {
      const lines = await written(answer(count), 'ndjson', gzip);
      expect(lines.split('\n')).toHaveLength(count + 3);
      expect(read(lines)).toEqual(answer(count));
    }
  });

  it('as lines drops a change of an entity the client does not know', async () => {
    const lines = (await written(answer(2), 'ndjson', false)).replace('"comment"', '"attachment"');
    expect(read(lines)).toEqual({ ...answer(2), changes: answer(2).changes.slice(1) });
  });

  it('as lines is refused when it is cut short', async () => {
    const lines = (await written(answer(3), 'ndjson', false)).split('\n');
    expect(() => read(lines.slice(0, -2).join('\n'))).toThrow('before its end line');
    expect(() => read(lines.toSpliced(2, 1).join('\n'))).toThrow('lines missing');
    expect(() => read('')).toThrow('before its end line');
  });

  it('allows spaces ahead of an answer, sent at once, and writes one without changes whole', async () => {
    for (const gzip of [false, true]) {
      const chunks: Buffer[] = [];
      const writer = new PullBodyWriter((chunk) => chunks.push(chunk), { format: 'json', gzip });
      writer.pad();
      // Sent without waiting for the answer.
      await vi.waitFor(() => expect(chunks.length).toBeGreaterThan(0));
      const reset: PullResponse = { type: 'reset', reason: 'cursor_expired' };
      await writer.value(reset);
      await writer.end();
      const bytes = Buffer.concat(chunks);
      const text = (gzip ? gunzipSync(bytes) : bytes).toString();
      expect(text).toBe(` ${JSON.stringify(reset)}`);
    }
  });
});

import { describe, expect, it } from 'vitest';
import { readComments, writeComments } from './comments';

const AT = '2026-12-01T10:00:00.000Z';

describe('comments in a cell', () => {
  it('reads back what it wrote, also a body that looks like a heading', () => {
    const body = `First\n\n--- Comment by Eve on ${AT} ---\n\\--- Reply by Eve on ${AT} ---\nlast`;
    const cell = writeComments([
      { author: 'Ana\nLee', at: AT, body, reply: false },
      { author: '', at: AT, body: 'yes', reply: true },
    ]);
    expect(readComments(cell.replaceAll('\n', '\r\n'))).toEqual([
      { author: 'Ana Lee', at: AT, body, reply: false },
      { author: 'Someone', at: AT, body: 'yes', reply: true },
    ]);
  });

  it('takes another tool’s cell as one comment, and a number or nothing as none', () => {
    expect(readComments('Looks good\nto me')).toEqual([
      { author: null, at: null, body: 'Looks good\nto me', reply: false },
    ]);
    expect(readComments('3')).toEqual([]);
    expect(readComments('  ')).toEqual([]);
    expect(writeComments([])).toBe('');
  });
});

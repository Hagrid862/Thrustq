import { describe, expect, it } from 'vitest';
import { guardCell, parseCsv, toCsv, unguardCell } from './csv';

describe('guardCell', () => {
  it.each(['=1+1', '+SUM(A1)', '-2+3', '@SUM(A1)', '\tx', '\rx', '＝1+1', '- an item'])(
    'puts a quote before %j, and takes it off again',
    (value) => {
      expect(guardCell(value)).toBe(`'${value}`);
      expect(unguardCell(guardCell(value))).toBe(value);
    },
  );

  it.each(['a;=cmd|x', 'a;"=HYPERLINK(1)', 'a\n=1+1', 'a\t@SUM(1)', "a\n- cmd|' /C calc'!A0"])(
    'guards what a `;` spreadsheet would start a cell with inside %j',
    (value) => {
      const guarded = guardCell(value);
      expect(guarded).toMatch(/[;\t\n][ "]*'[=@+-]/);
      expect(unguardCell(guarded)).toBe(value);
    },
  );

  it('takes off both quotes of a cell that starts with a tab and a formula', () => {
    expect(unguardCell(guardCell('\t=1'))).toBe('\t=1');
  });

  it.each(["'+' button", "'@here' does nothing", "  '@types/node': 22", "a;'=b", "''=1", "\t'=1"])(
    'gives %j back as it was written, quote and all',
    (value) => {
      expect(unguardCell(guardCell(value))).toBe(value);
    },
  );

  it('gives back any mix of quotes, separators and formula characters', () => {
    const alphabet = ["'", '"', ' ', ';', '\t', '\n', '=', '+', '-', '@', '(', 'a'];
    let seed = 1;
    const next = (below: number) => {
      seed = (seed * 48_271) % 2_147_483_647;
      return seed % below;
    };
    for (let at = 0; at < 5000; at++) {
      const value = Array.from({ length: next(12) }, () => alphabet[next(alphabet.length)]).join('');
      const guarded = guardCell(value);
      expect(unguardCell(guarded)).toBe(value);
      // No cell that a `;` or tab spreadsheet would cut out of it starts with `=` or `@`.
      expect(guarded).not.toMatch(/(?:^|[;\t\r\n][ "]*)[=@]/);
    }
  });

  it('takes no quadratic time on a long run of separators', () => {
    for (const run of ['\t', '\t-', ';+', ';  "']) {
      const value = run.repeat(100_000);
      expect(unguardCell(guardCell(value))).toBe(value);
    }
  });

  it('leaves ordinary text alone, a Markdown list too', () => {
    for (const value of ['Fix the login', 'Shopping:\n- milk\n- bread', "'quoted'", '2 = 2', '']) {
      expect(guardCell(value)).toBe(value);
      expect(unguardCell(value)).toBe(value);
    }
  });
});

describe('toCsv and parseCsv', () => {
  it('writes quoted, guarded cells that read back', () => {
    const rows = [
      ['Title', 'Description'],
      ['=1+1', 'two\r\nlines, "quoted"; and more'],
    ];
    const text = toCsv(rows);
    expect(text.startsWith('\uFEFF"Title","Description"\r\n"\'=1+1",')).toBe(true);
    expect(parseCsv(text)?.map((row) => row.map(unguardCell))).toEqual(rows);
  });

  it('reads `;` and tab files by their first line, and leaves out empty lines', () => {
    expect(parseCsv('a;b;c,d\n\n1;2;3,4\n')).toEqual([
      ['a', 'b', 'c,d'],
      ['1', '2', '3,4'],
    ]);
    expect(parseCsv('a\tb\r1\t2')).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
  });

  it('refuses a quote that is never closed', () => {
    expect(parseCsv('a\n"never')).toBeNull();
  });
});

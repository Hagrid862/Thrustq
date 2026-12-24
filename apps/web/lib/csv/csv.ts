/**
 * CSV text, both ways (#712, docs/guides/csv.md): the RFC 4180 reader of the import and the writer of the export. The
 * writer's cells can never be run as a formula by the spreadsheet that opens the file.
 */

/**
 * A spreadsheet reads a cell that starts with one of these as a formula. The full-width forms count too. A text that
 * already has `'` before one gets one more, so taking one off gives back exactly what was written.
 */
const STARTS_A_FORMULA = /^'*[=+\-@\t\r＝＋－＠]/;
/**
 * A spreadsheet set to `;` as its separator splits inside our quoted text, at a `;`, a tab or a line break, and reads
 * what follows as a cell of its own. `=` and `@` are guarded there; `+` and `-` only when that cell could call
 * something, so the "- " of a Markdown list stays as it is. Both look no further than the next separator: a long run of
 * them must not take quadratic time.
 */
const FORMULA_INSIDE = /([;\t\r\n][ "]*)(?='*(?:[=@＝＠]|[+\-＋－][^;\t\r\n(|!]*[(|!]))/g;
const GUARD_INSIDE = /([;\t\r\n][ "]*)'(?='*(?:[=@＝＠]|[+\-＋－][^;\t\r\n(|!]*[(|!]))/g;

/** The cell with a `'` wherever a spreadsheet would start a formula. */
export function guardCell(value: string): string {
  const inside = value.replace(FORMULA_INSIDE, "$1'");
  return STARTS_A_FORMULA.test(inside) ? `'${inside}` : inside;
}

/** Takes the `'` of `guardCell` off again, so an export imported again reads as it was written. */
export function unguardCell(value: string): string {
  const inside = value.replace(GUARD_INSIDE, '$1');
  return inside.startsWith("'") && STARTS_A_FORMULA.test(inside.slice(1)) ? inside.slice(1) : inside;
}

/** Every cell guarded and quoted, lines ended with CRLF, and a byte order mark so Excel reads it as UTF-8. */
export function toCsv(rows: readonly (readonly string[])[]): string {
  const line = (row: readonly string[]) => row.map((cell) => `"${guardCell(cell).replaceAll('"', '""')}"`).join(',');
  return `\uFEFF${rows.map(line).join('\r\n')}\r\n`;
}

/** The separator of a file: the one its first line has most of, outside quotes. Excel writes `;` in some locales. */
function separatorOf(text: string): string {
  const counts = new Map([
    [',', 0],
    [';', 0],
    ['\t', 0],
  ]);
  let quoted = false;
  for (const char of text) {
    if (char === '"') quoted = !quoted;
    else if (!quoted && (char === '\n' || char === '\r')) break;
    else if (!quoted && counts.has(char)) counts.set(char, (counts.get(char) as number) + 1);
  }
  return [...counts].reduce((best, next) => (next[1] > best[1] ? next : best))[0];
}

/** The rows of a CSV file, empty lines left out. `null` when a quoted cell is never closed. */
export function parseCsv(input: string): string[][] | null {
  const text = input.startsWith('\uFEFF') ? input.slice(1) : input;
  const separator = separatorOf(text);
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const endRow = () => {
    row.push(cell);
    if (row.some((value) => value.trim() !== '')) rows.push(row);
    row = [];
    cell = '';
  };
  for (let at = 0; at < text.length; at++) {
    const char = text[at] as string;
    if (quoted) {
      if (char !== '"') cell += char;
      else if (text[at + 1] === '"') {
        cell += '"';
        at++;
      } else quoted = false;
    } else if (char === '"' && cell === '') quoted = true;
    else if (char === separator) {
      row.push(cell);
      cell = '';
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[at + 1] === '\n') at++;
      endRow();
    } else cell += char;
  }
  if (quoted) return null;
  endRow();
  return rows;
}

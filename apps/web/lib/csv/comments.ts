/**
 * An issue's comments in one CSV cell (#776, docs/guides/csv.md): each under a line that says who wrote it and when,
 * the replies of a thread after its first comment. A line of a comment that looks like such a heading gets a `\` in
 * front, which the import takes off again.
 */

export type CellComment = {
  author: string;
  /** ISO time. */
  at: string;
  body: string;
  reply: boolean;
};

const HEADING = /^--- (Comment|Reply) by (.*) on (\d{4}-\d\d-\d\d[\d:.TZ+-]*) ---$/;
const LOOKS_LIKE_HEADING = /^\\*--- (?:Comment|Reply) by .* ---$/;

export function writeComments(comments: readonly CellComment[]): string {
  return comments
    .map(({ author, at, body, reply }) => {
      const name = author.replace(/\s+/g, ' ').trim() || 'Someone';
      const lines = body.split(/\r\n?|\n/).map((line) => (LOOKS_LIKE_HEADING.test(line) ? `\\${line}` : line));
      return `--- ${reply ? 'Reply' : 'Comment'} by ${name} on ${at} ---\n${lines.join('\n')}`;
    })
    .join('\n\n');
}

/**
 * The comments of a cell. A cell without a heading line, as another tool writes it, is one comment with no author and
 * no time. A cell that is only a number is a count, not a comment.
 */
export function readComments(
  cell: string,
): { author: string | null; at: string | null; body: string; reply: boolean }[] {
  const text = cell.replace(/\r\n?/g, '\n');
  const found: { author: string | null; at: string | null; lines: string[]; reply: boolean }[] = [];
  const before: string[] = [];
  for (const line of text.split('\n')) {
    const heading = HEADING.exec(line);
    if (heading) {
      const [, kind, author = '', at = ''] = heading;
      found.push({ author, at, lines: [], reply: kind === 'Reply' });
    } else {
      const last = found.at(-1);
      (last ? last.lines : before).push(last && LOOKS_LIKE_HEADING.test(line) ? line.slice(1) : line);
    }
  }
  if (found.length === 0) {
    const body = text.trim();
    return body === '' || /^\d+$/.test(body) ? [] : [{ author: null, at: null, body, reply: false }];
  }
  return found.map(({ lines, ...comment }) => ({ ...comment, body: lines.join('\n').replace(/\n+$/, '') }));
}

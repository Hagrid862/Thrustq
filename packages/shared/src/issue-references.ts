// An issue ID written in a text, such as `WEB-42` (#698, #776). The web app links it, and the server relates the two
// issues when a person writes it.

/** A key on its own: upper case, not part of a longer word. Every repeat is bounded, so a scan is linear in the text. */
export const ISSUE_KEY_PATTERN = /(?<![\w-])[A-Z]{2,5}-[1-9]\d{0,8}(?![\w-])/g;

/** The text without fenced and inline code, links and addresses: a key in those is not the writer naming an issue. */
function prose(markdown: string): string {
  const lines: string[] = [];
  let fence: string | null = null;
  for (const line of markdown.split('\n')) {
    const mark = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence !== null) {
      if (mark && mark[0] === fence[0] && mark.length >= fence.length && line.trim() === mark) fence = null;
    } else if (mark) fence = mark;
    else lines.push(line);
  }
  return (
    withoutCodeSpans(lines.join('\n'))
      // A link or an image whole, then an address on its own. Bounded, so unclosed brackets cost no more than closed.
      .replace(/\[[^[\]\n]{0,500}\]\([^()\s]{0,2000}\)/g, ' ')
      .replace(/\bhttps?:\/\/[^\s<>()]+/g, ' ')
  );
}

/** A code span opens with backticks and ends at the next run of as many. One pass: a run nothing closes is text. */
function withoutCodeSpans(text: string): string {
  const runs = [...text.matchAll(/`+/g)].map((match) => ({ at: match.index, length: match[0].length }));
  // For each run, the next one of its length.
  const next = new Array<number | undefined>(runs.length);
  const seen = new Map<number, number>();
  for (let index = runs.length - 1; index >= 0; index--) {
    const { length } = runs[index] as { length: number };
    next[index] = seen.get(length);
    seen.set(length, index);
  }
  let kept = '';
  let from = 0;
  for (let index = 0; index < runs.length; index++) {
    const closing = next[index];
    if (closing === undefined) continue;
    const open = runs[index] as { at: number };
    const close = runs[closing] as { at: number; length: number };
    kept += `${text.slice(from, open.at)} `;
    from = close.at + close.length;
    index = closing;
  }
  return kept + text.slice(from);
}

/** The IDs a text names in its prose, each once, in the order written. */
export function referencedIssueKeys(markdown: string): string[] {
  return [...new Set([...prose(markdown).matchAll(ISSUE_KEY_PATTERN)].map((match) => match[0]))];
}

/** Whether the caret stands right after an ID that `saved` doesn't name: its number may not be finished. */
export function isTypingIssueKey(text: string, caret: number, saved: string): boolean {
  const key = text.slice(0, caret).match(ENDS_WITH_KEY)?.[0];
  return key !== undefined && !/^[\w-]/.test(text.slice(caret)) && !referencedIssueKeys(saved).includes(key);
}

const ENDS_WITH_KEY = /(?<![\w-])[A-Z]{2,5}-[1-9]\d{0,8}$/;

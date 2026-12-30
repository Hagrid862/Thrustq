import { copyText } from '../invitation/invite';
import { routes } from '../routes';
import { toast } from '../toast';

/** What the browser says when it won't give the page the clipboard (F18, glossary "Copy prompt"). */
export const COPY_BLOCKED_TEXT = 'Couldn’t copy. Allow clipboard access and try again.';

/**
 * Puts `text` on the clipboard and says so with a toast (`done`, polite). When the browser blocks the clipboard the toast
 * is the warning one of the prototype ("Prototype: States", blocked clipboard), with the way out in it.
 */
export async function copyWithToast(text: string, done: string): Promise<boolean> {
  const copied = await copyText(text);
  if (copied) toast(done);
  else toast(COPY_BLOCKED_TEXT, { kind: 'rollback' });
  return copied;
}

/** A mention as stored (`[@Ada](mention:<user id>)`): outside the app its target means nothing. */
const MENTION = /\[(@(?:\\.|[^\]\\])*)\]\(mention:[^)\s]*\)/g;

/** "Copy as Markdown" (#699): the issue's ID and title as a heading, then its description. */
export function issueMarkdown(key: string, title: string, description: string): string {
  const body = description.replace(MENTION, '$1').trim();
  return `# ${key}: ${title}\n${body ? `\n${body}\n` : ''}`;
}

/** The absolute address of an issue: its ID once it has one, else its UUID, as the issue view and the list link it. */
export function issueLink(workspace: string, ref: string, origin = window.location.origin): string {
  return `${origin}${routes.issue(workspace, ref)}`;
}

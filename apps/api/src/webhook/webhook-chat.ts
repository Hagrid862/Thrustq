import type { IssueStatus, WebhookDeliveryEvent, WebhookFormat } from '@thrustq/shared';

// What a Slack, Discord or Microsoft Teams incoming webhook is sent (#707): one short message about one event, with a
// link to the issue. The text is people's (titles, comments, names), so it is escaped for each service and can't ping a
// channel or hide a link.

export type ChatFormat = Exclude<WebhookFormat, 'json'>;

/** The longest title and comment excerpt, in characters before escaping: under Discord's 2,000 even all escaped. */
const TITLE_MAX = 200;
const EXCERPT_MAX = 280;

const STATUS_NAMES: Record<IssueStatus, string> = {
  backlog: 'Backlog',
  todo: 'Todo',
  in_progress: 'In Progress',
  in_review: 'In Review',
  done: 'Done',
  canceled: 'Canceled',
};

const FIELD_NAMES: Record<string, string> = {
  title: 'title',
  description: 'description',
  priority: 'priority',
  due_date: 'due date',
  estimate: 'estimate',
  parent: 'parent',
  assignee: 'assignee',
  cycle: 'cycle',
  milestone: 'milestone',
  labels: 'labels',
};

export interface ChatEvent {
  readonly type: WebhookDeliveryEvent;
  /** Who made the change. Null for a test event. */
  readonly actor: string | null;
  /** Null for a test event. */
  readonly issue: { readonly key: string; readonly title: string; readonly url: string } | null;
  /** The `changes` of an `issue.updated`. */
  readonly changes?: readonly { field: string; to?: unknown }[];
  /** The Markdown of a comment that was written or edited. */
  readonly comment?: string;
}

/** What happened, as the words between the person and the issue's key, and after it. */
function phrase(event: ChatEvent): [before: string, after: string] {
  switch (event.type) {
    case 'issue.created':
      return ['created', ''];
    case 'issue.moved':
      return ['moved', ''];
    case 'comment.created':
      return ['commented on', ''];
    case 'comment.updated':
      return ['updated a comment on', ''];
    case 'comment.deleted':
      return ['deleted a comment on', ''];
    default: {
      const change = event.changes?.[0];
      if (!change) return ['updated', ''];
      if (change.field === 'status') {
        return ['moved', ` to ${STATUS_NAMES[change.to as IssueStatus] ?? String(change.to)}`];
      }
      if (change.field === 'archived') return [change.to ? 'archived' : 'unarchived', ''];
      if (change.field === 'deleted') return ['restored', ''];
      return [`changed the ${FIELD_NAMES[change.field] ?? change.field} of`, ''];
    }
  }
}

const cut = (text: string, max: number) => {
  const characters = [...text];
  return characters.length > max ? `${characters.slice(0, max - 1).join('')}…` : text;
};

/** A comment as one line of plain text: mentions as `@name`, without pictures and link addresses. */
export function plainExcerpt(markdown: string): string {
  const text = markdown
    .replace(/!\[[^\]]{0,500}\]\([^)]{0,2100}\)/g, '')
    .replace(/\[((?:\\.|[^\]\\]){0,500})\]\([^)]{0,2100}\)/g, '$1')
    .replace(/\\([\\[\]<|`*_~])/g, '$1')
    .replaceAll('&#96;', '`')
    .replace(/\s+/g, ' ')
    .trim();
  return cut(text, EXCERPT_MAX);
}

const TEST_MESSAGE = 'Test message from Thrustq. This channel is connected.';

const escapeSlack = (text: string) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const escapeMarkdown = (text: string) => text.replace(/[\\`*_~|<>[\]()#]/g, '\\$&');

/** The request body for a chat service. */
export function chatBody(format: ChatFormat, event: ChatEvent): string {
  const title = cut(event.issue?.title.replace(/\s+/g, ' ') ?? '', TITLE_MAX);
  const excerpt = event.comment ? plainExcerpt(event.comment) : '';
  const [before, after] = phrase(event);
  const actor = event.actor ?? 'Someone';
  const sentence = (plain: (text: string) => string, link: string) =>
    `${plain(actor)} ${before} ${link}${plain(after)}: ${plain(title)}`;
  const { issue } = event;

  if (format === 'slack') {
    const text = issue ? sentence(escapeSlack, `<${issue.url}|${issue.key}>`) : TEST_MESSAGE;
    return JSON.stringify({
      text: excerpt ? `${text}\n> ${escapeSlack(excerpt)}` : text,
      unfurl_links: false,
    });
  }
  if (format === 'discord') {
    const text = issue ? sentence(escapeMarkdown, `[${issue.key}](<${issue.url}>)`) : TEST_MESSAGE;
    return JSON.stringify({
      content: cut(excerpt ? `${text}\n> ${escapeMarkdown(excerpt)}` : text, 2000),
      // Nobody is pinged, whatever a title says.
      allowed_mentions: { parse: [] },
    });
  }
  // Teams: the Adaptive Card message a "Workflows" webhook takes.
  const text = issue ? sentence(escapeMarkdown, `[${issue.key}](${issue.url})`) : TEST_MESSAGE;
  return JSON.stringify({
    type: 'message',
    attachments: [
      {
        contentType: 'application/vnd.microsoft.card.adaptive',
        content: {
          $schema: 'http://adaptivecards.io/schemas/adaptive-card.json',
          type: 'AdaptiveCard',
          version: '1.4',
          body: [
            { type: 'TextBlock', text, wrap: true },
            ...(excerpt ? [{ type: 'TextBlock', text: escapeMarkdown(excerpt), wrap: true, isSubtle: true }] : []),
          ],
          ...(issue && { actions: [{ type: 'Action.OpenUrl', title: `Open ${issue.key}`, url: issue.url }] }),
        },
      },
    ],
  });
}

import type { IssueStatus, WebhookDeliveryEvent, WebhookFormat } from '@thrustq/shared';

// What a Slack, Discord or Microsoft Teams incoming webhook is sent (#707): one short message about one event, with a
// link to the issue, or to the document, project, initiative or cycle it is about (#713). The text is people's (titles, comments, names), so it is escaped for each service and can't ping a
// channel or hide a link.

export type ChatFormat = Exclude<WebhookFormat, 'json'>;

/** The longest title and comment excerpt, in characters before escaping: under Discord's 2,000 even all escaped. */
const TITLE_MAX = 200;
const EXCERPT_MAX = 280;

const STATUS_NAMES: Record<IssueStatus, string> = {
  triage: 'Triage',
  backlog: 'Backlog',
  todo: 'Todo',
  in_progress: 'In Progress',
  in_review: 'In Review',
  done: 'Done',
  canceled: 'Canceled',
  duplicate: 'Duplicate',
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
  /** Null for a test event and for an event that is not of an issue. The title of a deleted issue is empty. */
  readonly issue: { readonly key: string; readonly title: string; readonly url: string } | null;
  /** What an event that is not of an issue is about. Null once it is deleted: there is nothing to name or link. */
  readonly resource?: { readonly title: string; readonly url: string } | null;
  /** The `changes` of an `issue.updated`. */
  readonly changes?: readonly { field: string; to?: unknown }[];
  /** The Markdown of a comment or an update that was written or edited. */
  readonly comment?: string;
  /** A `comment.updated` that only resolved or reopened the thread: the text did not change. */
  readonly thread?: 'resolved' | 'reopened';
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
      return [event.thread ? `${event.thread} a thread on` : 'updated a comment on', ''];
    case 'comment.deleted':
      return ['deleted a comment on', ''];
    case 'issue.deleted':
      return ['deleted', ''];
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

/**
 * How a resource event is put: what the thing is called, with and without something after it, and, where the event says
 * who made it, what they did.
 */
const RESOURCE_WORDS: Record<string, { noun: string; deleted: string; created?: string }> = {
  project: { noun: 'Project', deleted: 'A project' },
  milestone: { noun: 'Milestone', deleted: 'A milestone' },
  project_update: {
    noun: 'Update of project',
    deleted: 'A project update',
    created: 'posted an update on project',
  },
  project_update_comment: {
    noun: 'Comment on an update of project',
    deleted: 'A comment on a project update',
    created: 'commented on an update of project',
  },
  initiative: { noun: 'Initiative', deleted: 'An initiative', created: 'created initiative' },
  initiative_update: {
    noun: 'Update of initiative',
    deleted: 'An initiative update',
    created: 'posted an update on initiative',
  },
  document: { noun: 'Document', deleted: 'A document', created: 'created document' },
  document_comment: {
    noun: 'Comment on document',
    deleted: 'A comment on a document',
    created: 'commented on document',
  },
  cycle: { noun: 'Cycle', deleted: 'A cycle' },
};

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
const escapeMarkdownText = (text: string) => text.replace(/[\\`*_~|<>[\]()#]/g, '\\$&');

/** Punctuation that ends a sentence or wraps an address, and is not part of it. */
const TRAILING = new Set(['.', ',', ';', ':', '!', '?', '*', '_', '~', '|', "'", '"']);

/**
 * How much of a run is the address: without the punctuation after it, and without a `)` that nothing in it opens.
 */
function addressLength(run: string): number {
  let open = 0;
  for (const character of run) open += character === '(' ? 1 : character === ')' ? -1 : 0;
  let end = run.length;
  while (end > 0) {
    const last = run[end - 1] ?? '';
    if (last === ')' && open < 0) open += 1;
    else if (!TRAILING.has(last)) break;
    end -= 1;
  }
  return end;
}

/**
 * Text for Discord or Teams, escaped but for bare addresses, which a backslash would break. An address run holds no
 * bracket, backslash or backtick, so it can't make a masked link or take the escape of what follows it.
 */
const escapeMarkdown = (text: string) =>
  text
    .split(/(https?:\/\/[^\s<>[\]\\`]+)/)
    .map((part, index) => {
      if (index % 2 === 0) return escapeMarkdownText(part);
      const end = addressLength(part);
      return part.slice(0, end) + escapeMarkdownText(part.slice(end));
    })
    .join('');

/** The request body for a chat service. */
export function chatBody(format: ChatFormat, event: ChatEvent): string {
  const oneLine = (text: string) => cut(text.replace(/\s+/g, ' '), TITLE_MAX);
  // Resolving a thread does not post its comment again.
  const excerpt = event.comment && !event.thread ? plainExcerpt(event.comment) : '';
  const actor = (event.actor ?? 'Someone').replace(/\s+/g, ' ');
  const { issue, resource } = event;
  const [entity = '', action = ''] = event.type.split('.');
  const words = RESOURCE_WORDS[entity];
  /** The whole message, with `plain` text escaped and `link` made as the service takes it. */
  const message = (plain: (text: string) => string, link: (url: string, label: string) => string) => {
    if (words) {
      if (!resource) return plain(`${words.deleted} was deleted.`);
      const named = link(resource.url, oneLine(resource.title));
      return event.actor && words.created && action === 'created'
        ? `${plain(actor)} ${words.created} ${named}`
        : `${words.noun} ${named} was ${action}`;
    }
    if (!issue) return TEST_MESSAGE;
    const [before, after] = phrase(event);
    const title = oneLine(issue.title);
    return `${plain(actor)} ${before} ${link(issue.url, issue.key)}${plain(after)}${title && `: ${plain(title)}`}`;
  };
  const opens = issue
    ? { title: `Open ${issue.key}`, url: issue.url }
    : resource && { title: 'Open', url: resource.url };

  if (format === 'slack') {
    const text = message(escapeSlack, (url, label) => `<${url}|${escapeSlack(label)}>`);
    return JSON.stringify({
      text: excerpt ? `${text}\n> ${escapeSlack(excerpt)}` : text,
      // No previews of addresses or pictures a title or a comment names.
      unfurl_links: false,
      unfurl_media: false,
    });
  }
  if (format === 'discord') {
    const text = message(escapeMarkdown, (url, label) => `[${escapeMarkdownText(label)}](<${url}>)`);
    return JSON.stringify({
      content: cut(excerpt ? `${text}\n> ${escapeMarkdown(excerpt)}` : text, 2000),
      // Nobody is pinged, whatever a title says.
      allowed_mentions: { parse: [] },
      // SUPPRESS_EMBEDS: no previews of addresses a title or a comment names.
      flags: 4,
    });
  }
  // Teams: the Adaptive Card message a "Workflows" webhook takes.
  const text = message(escapeMarkdown, (url, label) => `[${escapeMarkdownText(label)}](${url})`);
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
          ...(opens && { actions: [{ type: 'Action.OpenUrl', title: opens.title, url: opens.url }] }),
        },
      },
    ],
  });
}

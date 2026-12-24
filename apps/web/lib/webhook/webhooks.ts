import type {
  CreateWebhook,
  UpdateWebhook,
  Webhook,
  WebhookDelivery,
  WebhookDeliveryEvent,
  WebhookEvent,
  WebhookFormat,
  WebhookWithSecret,
} from '@thrustq/shared';
import { api } from '../api/client';
import { ApiRequestError } from '../api/error';
import { NEEDS_CONNECTION_TEXT } from '../sync/connection-guard';
import { inWorkspace } from '../workspace/acting';

/**
 * The owner's side of webhooks (#446, P12 to P14): what the "Webhooks" page asks the API, and the words it uses. Webhooks
 * are plain endpoints, online only, like API tokens. Plain TypeScript with no React.
 */

/** What a webhook can ask for, in the words of the page and in the order of the form. */
export const EVENT_CHOICES: readonly { value: WebhookEvent; group: string; label: string; hint?: string }[] = [
  { value: 'issue.created', group: 'Issues', label: 'Issue created', hint: 'An issue is made.' },
  {
    value: 'issue.updated',
    group: 'Issues',
    label: 'Issue updated',
    hint: 'A field changes: title, description, status, priority, assignee, due date, parent, cycle or labels.',
  },
  { value: 'issue.moved', group: 'Issues', label: 'Issue moved', hint: 'An issue moves to another project.' },
  { value: 'issue.deleted', group: 'Issues', label: 'Issue deleted', hint: 'An issue goes to the trash.' },
  { value: 'comment.created', group: 'Comments', label: 'Comment created', hint: 'A comment is written.' },
  { value: 'comment.updated', group: 'Comments', label: 'Comment edited', hint: 'A comment is edited.' },
  { value: 'comment.deleted', group: 'Comments', label: 'Comment deleted', hint: 'A comment is deleted.' },
  {
    value: 'project.updated',
    group: 'Projects',
    label: 'Project updated',
    hint: 'Its name, overview, access or archive changes.',
  },
  { value: 'milestone.created', group: 'Projects', label: 'Milestone created' },
  { value: 'milestone.updated', group: 'Projects', label: 'Milestone edited' },
  { value: 'milestone.deleted', group: 'Projects', label: 'Milestone deleted' },
  { value: 'project_update.created', group: 'Projects', label: 'Project update posted' },
  { value: 'project_update.updated', group: 'Projects', label: 'Project update edited' },
  { value: 'project_update.deleted', group: 'Projects', label: 'Project update deleted' },
  { value: 'project_update_comment.created', group: 'Projects', label: 'Update comment created' },
  { value: 'project_update_comment.updated', group: 'Projects', label: 'Update comment edited' },
  { value: 'project_update_comment.deleted', group: 'Projects', label: 'Update comment deleted' },
  { value: 'initiative.created', group: 'Initiatives', label: 'Initiative created' },
  { value: 'initiative.updated', group: 'Initiatives', label: 'Initiative edited' },
  { value: 'initiative.deleted', group: 'Initiatives', label: 'Initiative deleted' },
  { value: 'initiative_update.created', group: 'Initiatives', label: 'Initiative update posted' },
  { value: 'initiative_update.updated', group: 'Initiatives', label: 'Initiative update edited' },
  { value: 'initiative_update.deleted', group: 'Initiatives', label: 'Initiative update deleted' },
  { value: 'document.created', group: 'Documents', label: 'Document created' },
  {
    value: 'document.updated',
    group: 'Documents',
    label: 'Document edited',
    hint: 'Its title or text changes, it moves, or it is restored.',
  },
  { value: 'document.deleted', group: 'Documents', label: 'Document deleted', hint: 'A document goes to the trash.' },
  { value: 'document_comment.created', group: 'Documents', label: 'Document comment created' },
  {
    value: 'document_comment.updated',
    group: 'Documents',
    label: 'Document comment changed',
    hint: 'It is edited, resolved, reopened or reacted to.',
  },
  { value: 'document_comment.deleted', group: 'Documents', label: 'Document comment deleted' },
  { value: 'cycle.created', group: 'Cycles', label: 'Cycle created' },
  { value: 'cycle.updated', group: 'Cycles', label: 'Cycle changed' },
  { value: 'cycle.deleted', group: 'Cycles', label: 'Cycle deleted' },
];

/** The headings of the form, in order. */
export const EVENT_GROUPS: readonly string[] = [...new Set(EVENT_CHOICES.map((choice) => choice.group))];

/** What a webhook can send, in the order of the form. */
export const FORMAT_CHOICES: readonly { value: WebhookFormat; label: string }[] = [
  { value: 'json', label: 'JSON' },
  { value: 'slack', label: 'Slack' },
  { value: 'discord', label: 'Discord' },
  { value: 'teams', label: 'Teams' },
];

/** Where the address of a chat webhook comes from. */
export const CHAT_URL_HINTS: Record<Exclude<WebhookFormat, 'json'>, string> = {
  slack: 'The incoming webhook URL of a Slack app. It is stored and not shown again.',
  discord: 'The webhook URL from a Discord channel’s Integrations settings. It is stored and not shown again.',
  teams: 'The URL of a Teams “Workflows” webhook for a channel. It is stored and not shown again.',
};

export const formatLabel = (format: WebhookFormat) =>
  FORMAT_CHOICES.find((choice) => choice.value === format)?.label ?? format;

/** The name of an event in the log: the events of the form, and the test event. */
export function eventLabel(type: WebhookDeliveryEvent): string {
  if (type === 'ping') return 'Test event';
  return EVENT_CHOICES.find((choice) => choice.value === type)?.label ?? type;
}

/** Why a request got no usable answer. */
export type WebhookTrouble =
  | { kind: 'rate-limited'; retryAfterSeconds: number | undefined }
  /** The server refused for a reason of the webhook's state, and says it in a sentence (409). */
  | { kind: 'conflict'; message: string }
  /** The address is not acceptable (400 on `url`), with the server's words. */
  | { kind: 'invalid-url'; message: string }
  | { kind: 'not-found' }
  | { kind: 'offline' }
  | { kind: 'failed' };

function troubleOf(error: unknown): WebhookTrouble {
  if (!(error instanceof ApiRequestError)) return { kind: 'failed' };
  if (error.code === 'rate_limited') return { kind: 'rate-limited', retryAfterSeconds: error.retryAfterSeconds };
  if (error.code === 'conflict') return { kind: 'conflict', message: error.message };
  if (error.code === 'not_found') return { kind: 'not-found' };
  if (error.code === 'network_error') return { kind: 'offline' };
  if (error.code === 'validation_failed') {
    const url = error.issues.find((issue) => issue.path[0] === 'url');
    if (url) return { kind: 'invalid-url', message: url.message };
  }
  return { kind: 'failed' };
}

/** A sentence for a trouble. `what` completes "Couldn’t …". */
export function troubleText(trouble: WebhookTrouble, what: string): string {
  switch (trouble.kind) {
    case 'rate-limited': {
      const seconds = trouble.retryAfterSeconds;
      const wait =
        seconds === undefined ? 'later' : seconds < 90 ? 'in a minute' : `in ${Math.ceil(seconds / 60)} minutes`;
      return `Too many test events and redeliveries for this webhook. Try again ${wait}.`;
    }
    case 'conflict':
      return trouble.message;
    case 'invalid-url':
      return trouble.message;
    case 'not-found':
      return 'This webhook is gone. Reload the page.';
    case 'offline':
      return NEEDS_CONNECTION_TEXT;
    case 'failed':
      return `Couldn’t ${what}. Try again.`;
  }
}

export type Attempt<T> = { ok: true; value: T } | { ok: false; trouble: WebhookTrouble };

async function attempt<T>(run: () => Promise<T>): Promise<Attempt<T>> {
  try {
    return { ok: true, value: await run() };
  } catch (error) {
    return { ok: false, trouble: troubleOf(error) };
  }
}

/** `GET /api/webhooks`. Never throws. */
export function listWebhooks(signal?: AbortSignal): Promise<Attempt<Webhook[]>> {
  return attempt(async () => {
    const options = { ...(signal ? { signal } : {}), ...(await inWorkspace()) };
    return (await api('get', '/api/webhooks', options)).webhooks;
  });
}

/** `POST /api/webhooks`: the secret is in the answer, once. Never throws. */
export function createWebhook(input: CreateWebhook): Promise<Attempt<WebhookWithSecret>> {
  return attempt(async () => api('post', '/api/webhooks', { body: input, ...(await inWorkspace()) }));
}

/** `PATCH /api/webhooks/{webhookId}`. Never throws. */
export function updateWebhook(webhookId: string, input: UpdateWebhook): Promise<Attempt<Webhook>> {
  return attempt(() => api('patch', '/api/webhooks/{webhookId}', { path: { webhookId }, body: input }));
}

/** `DELETE /api/webhooks/{webhookId}`. Never throws. */
export function deleteWebhook(webhookId: string): Promise<Attempt<Webhook>> {
  return attempt(() => api('delete', '/api/webhooks/{webhookId}', { path: { webhookId } }));
}

/** `POST /api/webhooks/{webhookId}/rotate-secret`: a new secret, once. Never throws. */
export function rotateWebhookSecret(webhookId: string): Promise<Attempt<WebhookWithSecret>> {
  return attempt(() => api('post', '/api/webhooks/{webhookId}/rotate-secret', { path: { webhookId } }));
}

/** `POST /api/webhooks/{webhookId}/take-over`. Never throws. */
export function takeOverWebhook(webhookId: string): Promise<Attempt<Webhook>> {
  return attempt(() => api('post', '/api/webhooks/{webhookId}/take-over', { path: { webhookId } }));
}

/** `GET /api/webhooks/{webhookId}/deliveries`: the newest 50. Never throws. */
export function listDeliveries(webhookId: string, signal?: AbortSignal): Promise<Attempt<WebhookDelivery[]>> {
  return attempt(
    async () =>
      (
        await api('get', '/api/webhooks/{webhookId}/deliveries', {
          path: { webhookId },
          ...(signal ? { signal } : {}),
        })
      ).deliveries,
  );
}

/** `POST /api/webhooks/{webhookId}/ping`: queues a test event. Never throws. */
export function sendTestEvent(webhookId: string): Promise<Attempt<WebhookDelivery>> {
  return attempt(() => api('post', '/api/webhooks/{webhookId}/ping', { path: { webhookId } }));
}

/** `POST …/deliveries/{deliveryId}/redeliver`: queues the event of an entry again. Never throws. */
export function redeliver(webhookId: string, deliveryId: string): Promise<Attempt<WebhookDelivery>> {
  return attempt(() =>
    api('post', '/api/webhooks/{webhookId}/deliveries/{deliveryId}/redeliver', { path: { webhookId, deliveryId } }),
  );
}

/** How many events a webhook's row names before it counts the rest. */
const EVENTS_NAMED = 6;

/** "Issue created, Comment edited": what a webhook is told about, in the order of the form. */
export function eventsText(events: readonly WebhookEvent[]): string {
  const labels = EVENT_CHOICES.filter((choice) => events.includes(choice.value)).map((choice) => choice.label);
  if (labels.length <= EVENTS_NAMED) return labels.join(', ');
  return `${labels.slice(0, EVENTS_NAMED - 1).join(', ')} and ${labels.length - EVENTS_NAMED + 1} more`;
}

/** The host of an address, for a name in a sentence (the whole address can hold a path that is a secret). */
export function hostOf(url: string): string {
  return URL.parse(url)?.host ?? url;
}

/** What the log says about an entry's outcome: the status, or why there was none. A fixed reason, never a message. */
export function outcomeText(
  delivery: Pick<WebhookDelivery, 'state' | 'statusCode' | 'error' | 'nextAttemptAt'>,
): string {
  switch (delivery.state) {
    case 'delivered':
      return `Delivered${delivery.statusCode ? ` (${delivery.statusCode})` : ''}`;
    case 'waiting':
      return delivery.statusCode === 429 ? 'Waiting: the receiver asked to slow down' : 'Waiting';
    case 'skipped':
      return `Not sent: ${skipText(delivery.error)}`;
    case 'failed':
      return `Failed: ${failureText(delivery.statusCode, delivery.error)}`;
  }
}

const SKIPPED: Record<string, string> = {
  webhook_disabled: 'the webhook was off',
  team_changed: 'the webhook was given another team',
  left_team: 'the issue has left the webhook’s team',
  gone: 'the event no longer exists',
  not_visible: 'the person who made the webhook can’t see it',
  private_project: 'the issue is in a private project',
};

function skipText(error: string | null): string {
  return SKIPPED[error?.replace(/^skipped:/, '') ?? ''] ?? 'skipped';
}

const FAILURES: Record<string, string> = {
  timeout: 'no answer in 10 seconds',
  connection_refused: 'connection refused',
  connection_reset: 'connection reset',
  unreachable: 'unreachable',
  tls_error: 'certificate or TLS error',
  invalid_response: 'invalid answer',
  connection_failed: 'could not connect',
  'blocked:address_not_allowed': 'address not allowed',
  'blocked:host_not_allowed': 'host not allowed',
  'blocked:scheme_not_allowed': 'address must be https',
  'blocked:invalid_url': 'invalid address',
  'blocked:dns_failed': 'name not found',
  'blocked:no_address': 'name has no address',
};

function failureText(statusCode: number | null, error: string | null): string {
  if (!error) return statusCode ? `status ${statusCode}` : 'no answer';
  const status = /^http_(\d{3})$/.exec(error);
  if (status) return `status ${status[1]}`;
  if (FAILURES[error]) return FAILURES[error];
  return error.startsWith('blocked:') ? 'address not allowed' : 'could not deliver';
}

/** "120 ms", "1.4 s", or an empty string when nothing was measured. */
export function durationText(durationMs: number | null): string {
  if (durationMs === null) return '';
  return durationMs < 1000 ? `${durationMs} ms` : `${(durationMs / 1000).toFixed(1)} s`;
}

/** The time of an entry in the viewer's own calendar and clock, to the minute: "Dec 16, 12:00". */
export function whenText(iso: string | null, now = Date.now()): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('en', {
    month: 'short',
    day: 'numeric',
    ...(date.getFullYear() === new Date(now).getFullYear() ? {} : { year: 'numeric' }),
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

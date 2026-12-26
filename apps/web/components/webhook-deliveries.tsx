// biome-ignore-all lint/a11y/noRedundantRoles: the table stacks on a phone, and some browsers then drop its roles
'use client';

import { IconRefresh } from '@tabler/icons-react';
import { WEBHOOK_DELIVERY_LOG_SIZE, type WebhookDelivery } from '@thrustq/shared';
import { useEffect, useState } from 'react';
import { cx } from '../lib/cx';
import { toast } from '../lib/toast';
import {
  durationText,
  eventLabel,
  listDeliveries,
  outcomeText,
  redeliver,
  troubleText,
  whenText,
} from '../lib/webhook/webhooks';
import { Button } from './button';

type State = { status: 'loading' } | { status: 'failed' } | { status: 'ready'; deliveries: WebhookDelivery[] };

/** How often the log is read again while something the owner just asked for has not been sent. */
export const DELIVERY_POLL_MS = 3000;
/** An entry that is still `waiting` after this long is a retry that is due later: nobody is watching it. */
const RECENT_MS = 120_000;

const metaCell = 'px-12 py-6 text-text-secondary max-md:row-start-2 max-md:p-0 max-md:text-small';

/** The note under the event: what kind of attempt this is. */
function noteOf(delivery: WebhookDelivery): string | null {
  if (delivery.origin === 'redeliver') return 'Redelivery';
  if (delivery.origin === 'schedule' && delivery.attempt > 1) return `Attempt ${delivery.attempt}`;
  return null;
}

/**
 * The delivery log of one webhook (#446, P13): the newest 50 attempts, newest first, with the event, the result, how long
 * the receiver took and when. "Redeliver" queues the event of an entry again (one attempt, never retried; not for a test
 * event, which has its own button). A request is made by the delivery job within about 10 seconds, so after one is
 * queued the log reads itself again every 3 seconds until nothing recent is waiting; "Refresh" reads it on demand. The log
 * never holds a body, a signature, the secret or what the receiver answered.
 *
 * `refresh` is a counter the parent bumps when it queued something (a test event), so the log reads again at once.
 */
export function WebhookDeliveries({ webhookId, url, refresh }: { webhookId: string; url: string; refresh: number }) {
  const [state, setState] = useState<State>({ status: 'loading' });
  const [reads, setReads] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    // `refresh` and `reads` re-run it.
    void [refresh, reads];
    listDeliveries(webhookId, controller.signal).then((answer) => {
      if (controller.signal.aborted) return;
      setState((current) =>
        answer.ok
          ? { status: 'ready', deliveries: answer.value }
          : current.status === 'ready'
            ? current
            : { status: 'failed' },
      );
    });
    return () => controller.abort();
  }, [webhookId, refresh, reads]);

  const watching =
    state.status === 'ready' &&
    state.deliveries.some(
      (delivery) => delivery.state === 'waiting' && Date.now() - new Date(delivery.createdAt).getTime() < RECENT_MS,
    );
  useEffect(() => {
    if (!watching) return;
    const timer = setInterval(() => setReads((count) => count + 1), DELIVERY_POLL_MS);
    return () => clearInterval(timer);
  }, [watching]);

  const again = async (delivery: WebhookDelivery) => {
    if (busy) return;
    setBusy(delivery.id);
    const answer = await redeliver(webhookId, delivery.id);
    setBusy(null);
    if (!answer.ok) {
      toast(troubleText(answer.trouble, 'redeliver this event'));
      return;
    }
    toast('Queued. It is sent within a few seconds.');
    setReads((count) => count + 1);
  };

  return (
    <div className="flex flex-col gap-8 pt-4">
      <div className="flex items-center justify-between gap-12">
        <p className="m-0 text-small text-text-tertiary">
          The last {WEBHOOK_DELIVERY_LOG_SIZE} attempts. What your receiver answered is not kept.
        </p>
        <Button
          type="button"
          variant="text"
          size="small"
          icon={IconRefresh}
          aria-label={`Refresh the deliveries of ${url}`}
          onClick={() => setReads((count) => count + 1)}
        >
          Refresh
        </Button>
      </div>
      <Body state={state} url={url} busy={busy} onRedeliver={(delivery) => void again(delivery)} />
    </div>
  );
}

function Body({
  state,
  url,
  busy,
  onRedeliver,
}: {
  state: State;
  url: string;
  busy: string | null;
  onRedeliver: (delivery: WebhookDelivery) => void;
}) {
  if (state.status === 'loading') return <p className="m-0 py-4 text-small text-text-tertiary">Loading…</p>;
  if (state.status === 'failed') {
    return (
      <p className="m-0 py-4 text-small text-text-secondary">Couldn’t load the deliveries. Use Refresh to try again.</p>
    );
  }
  if (state.deliveries.length === 0) {
    return (
      <p className="m-0 py-4 text-small text-text-secondary">
        Nothing has been sent yet. Send a test event to see it here.
      </p>
    );
  }
  return (
    // `relative`: the `sr-only` headings of a phone are absolute, and would widen the page from outside this box.
    <div className="relative -mx-12 overflow-x-auto">
      <table role="table" aria-label={`Deliveries of ${url}`} className="w-full border-collapse text-left max-md:block">
        <thead role="rowgroup" className="max-md:sr-only">
          <tr role="row" className="text-small-medium text-text-tertiary">
            {['Event', 'Result', 'Duration', 'Time'].map((heading) => (
              <th key={heading} role="columnheader" scope="col" className="px-12 pb-4 font-medium">
                {heading}
              </th>
            ))}
            <th role="columnheader" scope="col" className="px-12 pb-4">
              <span className="sr-only">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody role="rowgroup" className="max-md:block">
          {state.deliveries.map((delivery) => (
            <DeliveryRow
              key={delivery.id}
              delivery={delivery}
              busy={busy !== null}
              onRedeliver={() => onRedeliver(delivery)}
            />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function DeliveryRow({
  delivery,
  busy,
  onRedeliver,
}: {
  delivery: WebhookDelivery;
  busy: boolean;
  onRedeliver: () => void;
}) {
  const note = noteOf(delivery);
  const when = delivery.attemptedAt ?? delivery.createdAt;
  const label = eventLabel(delivery.eventType);
  // A test event is sent with its own button, and an entry that has not been sent has nothing to send again.
  const canRedeliver = delivery.eventType !== 'ping' && delivery.state !== 'waiting';
  return (
    // A phone has no room for five columns: the event and "Redeliver" make a line, the result, duration and time the next.
    <tr
      role="row"
      className="text-body text-text-primary hover:bg-surface-hover max-md:grid max-md:grid-cols-[auto_auto_minmax(0,1fr)_auto] max-md:gap-x-12 max-md:border-border-default max-md:px-12 max-md:py-8 max-md:not-last:border-b"
    >
      <th role="rowheader" scope="row" className="rounded-l-8 px-12 py-6 font-normal max-md:col-span-3 max-md:p-0">
        {label}
        {note && <span className="block text-small text-text-tertiary">{note}</span>}
      </th>
      <td
        role="cell"
        className={cx(
          'px-12 py-6 max-md:col-start-1 max-md:row-start-2 max-md:p-0 max-md:text-small',
          delivery.state === 'failed' ? 'text-danger-text' : 'text-text-secondary',
        )}
      >
        {outcomeText(delivery)}
      </td>
      <td role="cell" className={cx(metaCell, 'max-md:col-start-2')}>
        {durationText(delivery.durationMs)}
      </td>
      <td role="cell" className={cx(metaCell, 'max-md:col-span-2 max-md:col-start-3 max-md:whitespace-nowrap')}>
        <time dateTime={when} title={when}>
          {whenText(when)}
        </time>
      </td>
      <td role="cell" className="rounded-r-8 px-8 py-4 text-right max-md:col-start-4 max-md:row-start-1 max-md:p-0">
        {canRedeliver && (
          <Button
            type="button"
            variant="text"
            size="small"
            aria-disabled={busy || undefined}
            aria-label={`Redeliver ${label} from ${whenText(when)}`}
            onClick={() => {
              if (!busy) onRedeliver();
            }}
          >
            Redeliver
          </Button>
        )}
      </td>
    </tr>
  );
}

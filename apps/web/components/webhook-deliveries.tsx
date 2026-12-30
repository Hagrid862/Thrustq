'use client';

import { IconRefresh } from '@tabler/icons-react';
import { WEBHOOK_DELIVERY_LOG_SIZE, type WebhookDelivery } from '@thrustq/shared';
import { useEffect, useState } from 'react';
import { cx } from '../lib/cx';
import { toast } from '../lib/toast';
import { usePhone } from '../lib/use-phone';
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
import { arrival } from './settings-section';

type State = { status: 'loading' } | { status: 'failed' } | { status: 'ready'; deliveries: WebhookDelivery[] };

/** How often the log is read again while something the owner just asked for has not been sent. */
export const DELIVERY_POLL_MS = 3000;
/** An entry that is still `waiting` after this long is a retry that is due later: nobody is watching it. */
const RECENT_MS = 120_000;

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
    <div className="flex flex-col gap-2 pt-1">
      <div className="flex items-center justify-between gap-3">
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
  const phone = usePhone();
  if (state.status === 'loading') return <p className="m-0 py-1 text-small text-text-tertiary">Loading…</p>;
  if (state.status === 'failed') {
    return (
      <p className={cx(arrival, 'm-0 py-1 text-small text-text-secondary')}>
        Couldn’t load the deliveries. Use Refresh to try again.
      </p>
    );
  }
  if (state.deliveries.length === 0) {
    return (
      <p className={cx(arrival, 'm-0 py-1 text-small text-text-secondary')}>
        Nothing has been sent yet. Send a test event to see it here.
      </p>
    );
  }
  return (
    <div className={cx(arrival, 'relative -mx-2 overflow-x-auto')}>
      <table aria-label={`Deliveries of ${url}`} className="w-full border-collapse text-left">
        <thead>
          <tr className="text-small-medium text-text-tertiary">
            {(phone ? ['Event', 'Result'] : ['Event', 'Result', 'Duration', 'Time']).map((heading) => (
              <th key={heading} scope="col" className="px-2 pb-1 font-normal">
                {heading}
              </th>
            ))}
            <th scope="col" className="px-2 pb-1">
              <span className="sr-only">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {state.deliveries.map((delivery) => (
            <DeliveryRow
              key={delivery.id}
              delivery={delivery}
              phone={phone}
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
  phone,
  busy,
  onRedeliver,
}: {
  delivery: WebhookDelivery;
  phone: boolean;
  busy: boolean;
  onRedeliver: () => void;
}) {
  const note = noteOf(delivery);
  const when = delivery.attemptedAt ?? delivery.createdAt;
  const label = eventLabel(delivery.eventType);
  // A test event is sent with its own button, and an entry that has not been sent has nothing to send again.
  const canRedeliver = delivery.eventType !== 'ping' && delivery.state !== 'waiting';
  const time = (
    <time dateTime={when} title={when}>
      {whenText(when)}
    </time>
  );
  return (
    // A new attempt fades in. Not `useListMotion`: the list of webhooks around this table has it, and would take
    // these rows for its own.
    <tr className={cx(arrival, 'text-body text-text-primary hover:bg-surface-pressed')}>
      <th scope="row" className="rounded-l-md px-2 py-1.5 font-normal">
        {label}
        {note && <span className="block text-small text-text-tertiary">{note}</span>}
        {phone && (
          <span className="block text-small text-text-tertiary">
            {time} · {durationText(delivery.durationMs)}
          </span>
        )}
      </th>
      <td className={cx('px-2 py-1.5', delivery.state === 'failed' ? 'text-danger-text' : 'text-text-secondary')}>
        {outcomeText(delivery)}
      </td>
      {!phone && (
        <>
          <td className="px-2 py-1.5 text-text-secondary">{durationText(delivery.durationMs)}</td>
          <td className="px-2 py-1.5 text-text-secondary">{time}</td>
        </>
      )}
      <td className="w-px rounded-r-md py-1 pr-1 text-right">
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

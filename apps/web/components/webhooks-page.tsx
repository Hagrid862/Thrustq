'use client';

import { IconPlus } from '@tabler/icons-react';
import { WEBHOOK_EDITOR_NOT_OWNER_REASON, type Webhook } from '@thrustq/shared';
import { type RefObject, useEffect, useRef, useState } from 'react';
import { cx } from '../lib/cx';
import { useListMotion } from '../lib/list/use-list-motion';
import { useStoreStatus, useTeams, useUser, useWorkspaceRole } from '../lib/store';
import { personLabel } from '../lib/store/query';
import { useSyncIdentity, useSyncStatus } from '../lib/sync/provider';
import { toast } from '../lib/toast';
import { useFocusAfterRemoval } from '../lib/use-focus-after-removal';
import { useKeptDialog } from '../lib/use-kept-dialog';
import {
  deleteWebhook,
  eventsText,
  formatLabel,
  listWebhooks,
  sendTestEvent,
  takeOverWebhook,
  troubleText,
  updateWebhook,
} from '../lib/webhook/webhooks';
import { Appear, Fold } from './appear';
import { Button } from './button';
import { ConfirmDialog } from './confirm-dialog';
import { SettingsPageColumn, SettingsPlaceholder } from './settings-page';
import { arrival, settingsTile } from './settings-section';
import { ShellContent } from './shell-content';
import { ShellHeader } from './shell-header';
import { ShellNotFound } from './shell-not-found';
import { WebhookDeliveries } from './webhook-deliveries';
import { WebhookDialog, type WebhookDialogState } from './webhook-dialogs';

const TITLE = 'Webhooks';

/** The guide, for the empty state: the file in the repository, which is where the docs live. */
const GUIDE_URL = 'https://github.com/Hagrid862/Thrustq/blob/dev/docs/guides/webhooks.md';

type State = { status: 'loading' } | { status: 'failed' } | { status: 'ready'; webhooks: Webhook[] };

/**
 * The "Webhooks" page (#446, P12 to P14, no Figma frame: built from `docs/design` with the API tokens page, #404): the
 * workspace's webhooks for owners, in the settings. The page decides from the local copy who may see it, like
 * workspace settings: a member who opens the address gets Not found, and until the copy says who they are the skeleton shows.
 *
 * Each webhook shows its address, what it is sent for, and whether it is on (with the reason when the server turned it
 * off), with: Send test event, Deliveries (the last 50, with Redeliver on one), Edit, Turn off or on, Rotate secret, Take
 * over (when someone else made it) and Delete behind a confirmation. Create and Rotate end on the secret, shown once
 * with Copy. Webhooks are plain endpoints, so all of it needs a connection, as the API tokens page does.
 */
export function WebhooksPage() {
  const identity = useSyncIdentity();
  const status = useStoreStatus();
  const sync = useSyncStatus();
  const role = useWorkspaceRole(identity?.userId);

  if (!identity || status !== 'ready') return <SettingsPlaceholder title={TITLE} />;
  if (role === 'owner') return <Webhooks userId={identity.userId} />;
  // A member, or someone with no current membership in a copy that has had its first pull. Before that pull the role
  // may still be on its way.
  if (role !== null || sync.hasCopy) return <ShellNotFound />;
  return <SettingsPlaceholder title={TITLE} />;
}

function Webhooks({ userId }: { userId: string }) {
  const [state, setState] = useState<State>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [dialog, setDialog] = useState<WebhookDialogState | null>(null);
  const opener = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    // `attempt` re-runs it after "Try again".
    void attempt;
    listWebhooks(controller.signal).then((answer) => {
      if (controller.signal.aborted) return;
      setState((current) =>
        answer.ok
          ? { status: 'ready', webhooks: answer.value }
          : current.status === 'ready'
            ? current
            : { status: 'failed' },
      );
    });
    return () => controller.abort();
  }, [attempt]);

  /** A new or changed webhook, as the server has it now. */
  const changed = (webhook: Webhook) =>
    setState((current) => {
      const webhooks = current.status === 'ready' ? current.webhooks : [];
      return {
        status: 'ready',
        webhooks: webhooks.some((entry) => entry.id === webhook.id)
          ? webhooks.map((entry) => (entry.id === webhook.id ? webhook : entry))
          : [webhook, ...webhooks],
      };
    });
  const removed = (id: string) =>
    setState((current) =>
      current.status === 'ready'
        ? { status: 'ready', webhooks: current.webhooks.filter((entry) => entry.id !== id) }
        : current,
    );
  const open = (next: WebhookDialogState, from?: { currentTarget: HTMLElement }) => {
    opener.current = from?.currentTarget ?? null;
    setDialog(next);
  };

  return (
    <>
      <ShellHeader
        title={TITLE}
        actions={
          <Button
            type="button"
            variant="primary"
            size="small"
            icon={IconPlus}
            onClick={(event) => open({ kind: 'create' }, event)}
          >
            Create webhook
          </Button>
        }
      />
      <ShellContent>
        <SettingsPageColumn>
          <p className="m-0 max-w-144 px-4 py-2 text-small text-text-secondary">
            A webhook sends a signed request to an address of yours, or a message to a Slack, Discord or Teams channel,
            when something happens in the workspace, or in one team. It sees what the owner who made it sees.
          </p>
          <WebhookList
            state={state}
            userId={userId}
            onRetry={() => setAttempt((count) => count + 1)}
            onChanged={changed}
            onRemoved={removed}
            onCreate={(event) => open({ kind: 'create' }, event)}
            onEdit={(webhook, event) => open({ kind: 'edit', webhook }, event)}
            onRotate={(webhook, event) => open({ kind: 'rotate', webhook }, event)}
          />
        </SettingsPageColumn>
      </ShellContent>
      <WebhookDialog state={dialog} onClose={() => setDialog(null)} onChanged={changed} returnFocus={opener} />
    </>
  );
}

/** A chat webhook has no secret of ours to rotate, and its address can't be read back to be checked. */
const rotateToo = (webhook: Webhook, who: string) =>
  webhook.format === 'json'
    ? `, and rotate the secret, which ${who} may know`
    : '. It is not shown in full: if you are not sure of it, enter it again under Edit first';

type ClickFrom = { currentTarget: HTMLElement };

/** The webhook whose deleting is being confirmed. */
type Deleting = { id: string; url: string; returnFocus: RefObject<HTMLElement | null> };

/** What stands where the list would: loading, failed or empty. */
const listNote = 'm-0 rounded-lg bg-surface-group-header p-4 forced-colors:border';

function WebhookList({
  state,
  userId,
  onRetry,
  onChanged,
  onRemoved,
  onCreate,
  onEdit,
  onRotate,
}: {
  state: State;
  userId: string;
  onRetry: () => void;
  onChanged: (webhook: Webhook) => void;
  onRemoved: (id: string) => void;
  onCreate: (event: ClickFrom) => void;
  onEdit: (webhook: Webhook, event: ClickFrom) => void;
  onRotate: (webhook: Webhook, event: ClickFrom) => void;
}) {
  const ids = state.status === 'ready' ? state.webhooks.map((webhook) => webhook.id) : null;
  const rows = useFocusAfterRemoval(ids);
  const box = useRef<HTMLDivElement>(null);
  useListMotion(box, ids);
  const [deleting, setDeleting] = useState<Deleting | null>(null);
  const dialog = useKeptDialog(deleting);

  const remove = async ({ id }: Deleting) => {
    const answer = await deleteWebhook(id);
    if (!answer.ok) {
      toast(troubleText(answer.trouble, 'delete the webhook'));
      throw new Error('delete failed');
    }
    toast('Webhook deleted');
    onRemoved(id);
  };

  if (state.status === 'loading') return <p className={cx(listNote, 'text-small text-text-tertiary')}>Loading…</p>;
  if (state.status === 'failed') {
    return (
      <p className={cx(arrival, listNote, 'text-small text-text-secondary')}>
        Couldn’t load the webhooks.{' '}
        <Button variant="text" size="small" onClick={onRetry}>
          Try again
        </Button>
      </p>
    );
  }
  const target = dialog.target;
  return (
    <>
      {/* The box stays when the last webhook goes, so it can fade out. */}
      <div ref={box} className="relative">
        {state.webhooks.length === 0 ? (
          <div className={cx(arrival, listNote, 'flex flex-col items-start gap-3')}>
            <p className="m-0 max-w-120 text-reading text-text-secondary">
              No webhooks yet. Create one to have Thrustq call your server when an issue or a comment changes.
            </p>
            <div className="flex items-center gap-3">
              <Button type="button" onClick={onCreate}>
                Create webhook
              </Button>
              <a
                href={GUIDE_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="rounded-xs text-small text-accent-text underline outline-offset-2 focus-visible:outline-2 focus-visible:outline-accent-focus focus-visible:outline-solid"
              >
                How webhooks work
              </a>
            </div>
          </div>
        ) : (
          <ul
            aria-label="Webhooks"
            onFocus={rows.onFocus}
            className={cx(
              arrival,
              'm-0 flex list-none flex-col gap-2 p-0 @min-[60rem]:grid @min-[60rem]:grid-cols-2 @min-[60rem]:items-start',
            )}
          >
            {state.webhooks.map((webhook) => (
              <WebhookItem
                key={webhook.id}
                webhook={webhook}
                userId={userId}
                onChanged={onChanged}
                // What "Try again" does: the list is read anew.
                onStale={onRetry}
                onDelete={(returnFocus) => setDeleting({ id: webhook.id, url: webhook.url, returnFocus })}
                onEdit={(event) => onEdit(webhook, event)}
                onRotate={(event) => onRotate(webhook, event)}
              />
            ))}
          </ul>
        )}
      </div>
      <ConfirmDialog
        open={dialog.open}
        onOpenChange={(open) => {
          if (!open) setDeleting(null);
        }}
        tone="danger"
        title={`Delete ${target?.url}?`}
        confirmLabel="Delete webhook"
        returnFocus={target?.returnFocus}
        onConfirm={() => (target ? remove(target) : undefined)}
      >
        Nothing more is sent to it, and its delivery log is deleted. This can’t be undone.
      </ConfirmDialog>
    </>
  );
}

/** What the row asks before it does it: the words as they were when asked, so they stand still while it closes. */
type Asking = {
  kind: 'adopt' | 'takeOver';
  url: string;
  body: string;
  returnFocus: RefObject<HTMLElement | null>;
};

function WebhookItem({
  webhook,
  userId,
  onChanged,
  onStale,
  onDelete,
  onEdit,
  onRotate,
}: {
  webhook: Webhook;
  userId: string;
  onChanged: (webhook: Webhook) => void;
  onStale: () => void;
  onDelete: (returnFocus: RefObject<HTMLElement | null>) => void;
  onEdit: (event: ClickFrom) => void;
  onRotate: (event: ClickFrom) => void;
}) {
  const teams = useTeams();
  const maker = useUser(webhook.createdById);
  const makerRole = useWorkspaceRole(webhook.createdById);
  const urlSetterRole = useWorkspaceRole(webhook.urlSetById ?? webhook.createdById);
  const keySetterRole = useWorkspaceRole(webhook.signingKeySetById ?? webhook.createdById);
  const [expanded, setExpanded] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState<Asking | null>(null);
  const question = useKeptDialog(asking);
  const turnOnButton = useRef<HTMLButtonElement>(null);
  const takeOverButton = useRef<HTMLButtonElement>(null);
  const deleteButton = useRef<HTMLButtonElement>(null);
  const log = `webhook-log-${webhook.id}`;
  const mine = webhook.createdById === userId;
  // Turning on a webhook that lost its creator makes this owner its creator (#527), so it asks first. So does one whose
  // address or secret a former owner had set, whatever turned it off: a pause leaves no reason.
  const makerLost = !mine && makerRole !== 'owner';
  const editorLost =
    webhook.disabledReason === WEBHOOK_EDITOR_NOT_OWNER_REASON ||
    (!makerLost && (urlSetterRole !== 'owner' || keySetterRole !== 'owner'));
  const adopts = !webhook.enabled && (makerLost || editorLost);
  const scope = webhook.teamId
    ? `Team ${teams.find((team) => team.id === webhook.teamId)?.name ?? ''}`.trim()
    : 'Whole workspace';

  /** One action at a time per webhook; the buttons say they are busy and stay focusable. */
  const run = async (action: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    try {
      await action();
    } finally {
      setBusy(false);
    }
  };

  const test = () =>
    run(async () => {
      const answer = await sendTestEvent(webhook.id);
      if (!answer.ok) {
        toast(troubleText(answer.trouble, 'send the test event'));
        return;
      }
      toast('Test event queued. It is sent within a few seconds.');
      setExpanded(true);
      setRefresh((count) => count + 1);
    });

  /**
   * Answers whether the server did it; a refusal is told in a toast. `confirmedUrl` is the address the owner was asked
   * about.
   */
  const setEnabled = async (enabled: boolean, confirmedUrl?: string): Promise<boolean> => {
    const answer = await updateWebhook(webhook.id, { enabled, ...(confirmedUrl !== undefined && { confirmedUrl }) });
    if (!answer.ok) {
      toast(troubleText(answer.trouble, enabled ? 'turn the webhook on' : 'turn the webhook off'));
      // The webhook is not as this page has it: read it again, so that it asks about what is there now.
      if (answer.trouble.kind === 'conflict') onStale();
      return false;
    }
    // Not from the change of creator alone: on a stale page someone else may have taken it over before.
    const { createdById } = answer.value;
    if (createdById === userId && webhook.createdById !== userId) toast('Turned on. You made this webhook now.');
    onChanged(answer.value);
    return true;
  };

  const toggleEnabled = () =>
    run(async () => {
      await setEnabled(!webhook.enabled);
    });

  const adopt = async (url: string) => {
    if (!(await setEnabled(true, url))) throw new Error('turn on failed');
  };

  const takeOver = async () => {
    const answer = await takeOverWebhook(webhook.id);
    if (!answer.ok) {
      toast(troubleText(answer.trouble, 'take over the webhook'));
      throw new Error('take over failed');
    }
    toast('You made this webhook. Turn it on when you are ready.');
    onChanged(answer.value);
  };

  const askAdopt = () =>
    setAsking({
      kind: 'adopt',
      url: webhook.url,
      returnFocus: turnOnButton,
      body: editorLost
        ? `A former owner set its address or secret, and you answer for them from now on. Check that you trust the address${rotateToo(webhook, 'they')}.`
        : `Its maker is no longer an owner, so you become its maker: it sends what you can see (an owner sees every project${webhook.format === 'json' || webhook.includePrivate ? '' : ', private ones left out'}) to this address. Check that you trust the address${rotateToo(webhook, 'the maker')}.`,
    });
  const askTakeOver = () =>
    setAsking({
      kind: 'takeOver',
      url: webhook.url,
      returnFocus: takeOverButton,
      body: 'It will act with your visibility from now on (an owner sees every project). It keeps its address, events and secret, and stays as it is: turn it on yourself if it is off.',
    });

  const inert = busy || undefined;
  const asked = question.target;
  return (
    <li data-row={webhook.id} data-motion-key={webhook.id} className={cx(settingsTile, 'gap-2')}>
      <div className="flex min-w-0 flex-col gap-0.5 px-2 pt-1">
        <h2 className="m-0 truncate text-body-medium font-semibold text-text-primary" title={webhook.url}>
          {webhook.url}
        </h2>
        <p className="m-0 text-small text-text-secondary">
          {webhook.format !== 'json' && `${formatLabel(webhook.format)} · `}
          {scope} · {eventsText(webhook.events)}
          {webhook.includePrivate && ' · Private projects included'}
        </p>
        <p className="m-0 text-small text-text-secondary">
          <span className={webhook.enabled ? 'text-text-primary' : 'text-danger-text'}>
            {webhook.enabled ? 'On' : 'Off'}
          </span>
          {' · '}
          {mine ? 'Made by you' : `Made by ${maker ? personLabel(maker) : 'someone who left'}`}
        </p>
        <Fold>
          {webhook.disabledReason ? <p className="m-0 text-small text-danger-text">{webhook.disabledReason}</p> : null}
        </Fold>
      </div>
      <div className="flex flex-wrap items-center gap-2 px-2 pb-1">
        <Button
          type="button"
          variant="secondary"
          size="small"
          aria-disabled={inert}
          aria-label={`Send test event to ${webhook.url}`}
          onClick={() => void test()}
        >
          Send test event
        </Button>
        <Button
          type="button"
          variant="secondary"
          size="small"
          aria-expanded={expanded}
          aria-controls={log}
          aria-label={`Deliveries of ${webhook.url}`}
          onClick={() => setExpanded((open) => !open)}
        >
          Deliveries
        </Button>
        <Button
          type="button"
          variant="text"
          size="small"
          aria-label={`Edit ${webhook.url}`}
          onClick={(event) => onEdit(event)}
        >
          Edit
        </Button>
        {adopts ? (
          <Button
            ref={turnOnButton}
            type="button"
            variant="text"
            size="small"
            aria-haspopup="dialog"
            aria-label={`Turn on ${webhook.url}`}
            onClick={askAdopt}
          >
            Turn on
          </Button>
        ) : (
          <Button
            type="button"
            variant="text"
            size="small"
            aria-disabled={inert}
            aria-label={`${webhook.enabled ? 'Turn off' : 'Turn on'} ${webhook.url}`}
            onClick={() => void toggleEnabled()}
          >
            {webhook.enabled ? 'Turn off' : 'Turn on'}
          </Button>
        )}
        {webhook.format === 'json' && (
          <Button
            type="button"
            variant="text"
            size="small"
            aria-label={`Rotate secret of ${webhook.url}`}
            onClick={(event) => onRotate(event)}
          >
            Rotate secret
          </Button>
        )}
        <Appear>
          {!mine && (
            <span className="motion-fade">
              <Button
                ref={takeOverButton}
                type="button"
                variant="text"
                size="small"
                aria-haspopup="dialog"
                aria-label={`Take over ${webhook.url}`}
                onClick={askTakeOver}
              >
                Take over
              </Button>
            </span>
          )}
        </Appear>
        <Button
          ref={deleteButton}
          type="button"
          variant="danger-text"
          size="small"
          aria-haspopup="dialog"
          aria-label={`Delete ${webhook.url}`}
          onClick={() => onDelete(deleteButton)}
        >
          Delete
        </Button>
      </div>
      <Fold outer="-mt-2" className="px-2 pt-2 pb-1">
        {expanded ? (
          <section id={log} aria-label={`Deliveries of ${webhook.url}`}>
            <WebhookDeliveries webhookId={webhook.id} url={webhook.url} refresh={refresh} />
          </section>
        ) : null}
      </Fold>
      <ConfirmDialog
        open={question.open}
        onOpenChange={(open) => {
          if (!open) setAsking(null);
        }}
        title={asked?.kind === 'adopt' ? `Turn on ${asked.url}?` : `Take over ${asked?.url}?`}
        confirmLabel={asked?.kind === 'adopt' ? 'Turn on' : 'Take over'}
        returnFocus={asked?.returnFocus}
        onConfirm={asked?.kind === 'adopt' ? () => adopt(asked.url) : takeOver}
      >
        {asked?.body}
      </ConfirmDialog>
    </li>
  );
}

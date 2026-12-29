'use client';

import { Dialog } from '@base-ui/react/dialog';
import { IconCheck, IconChevronDown, IconCopy } from '@tabler/icons-react';
import type { Webhook, WebhookEvent, WebhookFormat, WebhookWithSecret } from '@thrustq/shared';
import { type FormEvent, type RefObject, useEffect, useRef, useState } from 'react';
import { cx } from '../lib/cx';
import { copyText } from '../lib/invitation/invite';
import { useTeams } from '../lib/store';
import { toast } from '../lib/toast';
import { useKeptDialog } from '../lib/use-kept-dialog';
import {
  CHAT_URL_HINTS,
  createWebhook,
  EVENT_CHOICES,
  EVENT_GROUPS,
  FORMAT_CHOICES,
  hostOf,
  rotateWebhookSecret,
  troubleText,
  updateWebhook,
} from '../lib/webhook/webhooks';
import { Fold } from './appear';
import { Button } from './button';
import { Checkbox } from './checkbox';
import { Field, useFieldControl } from './field';
import { Icon } from './icon';
import { formDialog, scrimClass } from './overlay';
import { SegmentedControl } from './segmented-control';
import { arrival } from './settings-section';
import { TextInput, textControlEdge } from './text-input';

/** What the dialog is for. `edit` and `rotate` name the webhook. */
export type WebhookDialogState =
  | { kind: 'create' }
  | { kind: 'edit'; webhook: Webhook }
  | { kind: 'rotate'; webhook: Webhook };

type Props = {
  /** Null while closed. */
  state: WebhookDialogState | null;
  onClose: () => void;
  /** A webhook was made, changed or had its secret rotated: the page shows the new row. */
  onChanged: (webhook: Webhook) => void;
  returnFocus: RefObject<HTMLElement | null>;
};

/**
 * The create, edit and rotate dialog (#446), a form `dialog` like the API token one (#404): 400 wide on the scrim. Create
 * and rotate end on the secret, shown once with Copy; only "Done" closes that step: `Esc` and the scrim do nothing, so a
 * stray key can't lose it. The secret lives in this dialog's state and nowhere else (not the list, not storage, not the
 * address) and is gone when it closes.
 */
export function WebhookDialog({ state, onClose, onChanged, returnFocus }: Props) {
  const revealing = useRef(false);
  // A create, edit or rotate request is on its way: its answer holds the secret, so `Esc` waits for it like Cancel does.
  const pending = useRef(false);
  // What it showed stays until it has left.
  const kept = useKeptDialog(state);
  return (
    <Dialog.Root
      open={kept.open}
      onOpenChange={(next, details) => {
        if (!next && (revealing.current || pending.current)) {
          details.cancel();
          return;
        }
        if (!next) onClose();
      }}
      disablePointerDismissal
    >
      <Dialog.Portal>
        <Dialog.Backdrop className={scrimClass} />
        <Dialog.Popup
          // Base UI makes the rest of the page inert but leaves `aria-modal` out; accessibility.md asks for it.
          aria-modal="true"
          finalFocus={returnFocus}
          className={formDialog}
        >
          {kept.target && (
            <Steps
              key={kept.opening}
              state={kept.target}
              revealing={revealing}
              pending={pending}
              onClose={onClose}
              onChanged={onChanged}
            />
          )}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function Steps({
  state,
  revealing,
  pending,
  onClose,
  onChanged,
}: {
  state: WebhookDialogState;
  revealing: RefObject<boolean>;
  pending: RefObject<boolean>;
  onClose: () => void;
  onChanged: (webhook: Webhook) => void;
}) {
  // The only place the secret is kept. Unmounting the dialog drops it.
  const [fresh, setFresh] = useState<WebhookWithSecret | null>(null);
  useEffect(() => {
    revealing.current = fresh !== null;
    return () => {
      revealing.current = false;
    };
  }, [fresh, revealing]);
  const made = (result: WebhookWithSecret) => {
    onChanged(result.webhook);
    setFresh(result);
  };
  // A chat service checks no signature, so there is no secret to hand over.
  const created = (result: WebhookWithSecret) => {
    if (result.webhook.format === 'json') return made(result);
    onChanged(result.webhook);
    toast('Webhook saved');
    onClose();
  };
  if (fresh) return <Reveal fresh={fresh} rotated={state.kind === 'rotate'} onDone={onClose} />;
  if (state.kind === 'rotate')
    return <RotateStep webhook={state.webhook} pending={pending} onCancel={onClose} onRotated={made} />;
  return (
    <WebhookForm
      webhook={state.kind === 'edit' ? state.webhook : undefined}
      pending={pending}
      onCancel={onClose}
      onCreated={created}
      onSaved={(webhook) => {
        onChanged(webhook);
        toast('Webhook saved');
        onClose();
      }}
    />
  );
}

type Scope = 'workspace' | 'team';

const SCOPE_OPTIONS = [
  { value: 'workspace', label: 'Whole workspace' },
  { value: 'team', label: 'One team' },
] as const;

/** A native `select` drawn like `input`, as the one of the create project dialog: it has a real label and every browser's picker. */
function TeamSelect({
  teams,
  value,
  onChange,
  disabled,
}: {
  teams: readonly { id: string; name: string }[];
  value: string;
  onChange: (id: string) => void;
  disabled: boolean;
}) {
  const control = useFieldControl({ disabled });
  return (
    <span className="relative flex">
      <select
        {...control}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className={cx(
          'h-input w-full min-w-0 cursor-pointer appearance-none rounded-control pr-10 pl-4',
          textControlEdge,
        )}
      >
        {teams.map((team) => (
          <option key={team.id} value={team.id}>
            {team.name}
          </option>
        ))}
      </select>
      <Icon
        as={IconChevronDown}
        className="pointer-events-none absolute top-1/2 right-4 -translate-y-1/2 text-text-tertiary"
      />
    </span>
  );
}

function WebhookForm({
  webhook,
  pending,
  onCancel,
  onCreated,
  onSaved,
}: {
  webhook: Webhook | undefined;
  pending: RefObject<boolean>;
  onCancel: () => void;
  onCreated: (made: WebhookWithSecret) => void;
  onSaved: (webhook: Webhook) => void;
}) {
  const teams = useTeams();
  const [format, setFormat] = useState<WebhookFormat>(webhook?.format ?? 'json');
  const [includePrivate, setIncludePrivate] = useState(webhook?.includePrivate ?? false);
  const chat = format !== 'json';
  // A chat webhook's address is its secret and is not read back: the field is empty, and empty keeps it.
  const [url, setUrl] = useState(webhook && webhook.format === 'json' ? webhook.url : '');
  const [events, setEvents] = useState<readonly WebhookEvent[]>(webhook?.events ?? []);
  const [scope, setScope] = useState<Scope>(webhook?.teamId ? 'team' : 'workspace');
  const [teamId, setTeamId] = useState(webhook?.teamId ?? '');
  const [urlError, setUrlError] = useState<string | undefined>();
  const [eventsError, setEventsError] = useState<string | undefined>();
  const [note, setNote] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const urlField = useRef<HTMLInputElement>(null);
  const running = useRef(false);

  const chosenTeam = teams.find((team) => team.id === teamId)?.id ?? teams[0]?.id ?? teamId;
  const editing = webhook !== undefined;

  const toggle = (event: WebhookEvent, on: boolean) => {
    if (busy) return;
    setEvents((current) => (on ? [...current, event] : current.filter((entry) => entry !== event)));
    setEventsError(undefined);
  };

  const submit = async (submitted: FormEvent) => {
    submitted.preventDefault();
    if (running.current) return;
    const trimmed = url.trim();
    const keepUrl = !trimmed && editing && chat;
    if (!trimmed && !keepUrl) {
      setUrlError('Enter the address that should receive the requests.');
      urlField.current?.focus();
      return;
    }
    if (events.length === 0) {
      setEventsError('Choose at least one event.');
      return;
    }
    if (scope === 'team' && !chosenTeam) {
      setNote('There is no team to choose. Make a team first, or send the whole workspace.');
      return;
    }
    running.current = true;
    pending.current = true;
    setBusy(true);
    setUrlError(undefined);
    setNote(undefined);
    // In the order of the form, so the same choice is the same list.
    const ordered = EVENT_CHOICES.map((choice) => choice.value).filter((value) => events.includes(value));
    const body = {
      events: ordered,
      teamId: scope === 'team' ? chosenTeam : null,
      ...(chat && { includePrivate }),
    };
    const answer = editing
      ? await updateWebhook(webhook.id, { ...body, ...(!keepUrl && { url: trimmed }) })
      : await createWebhook({ ...body, url: trimmed, ...(chat && { format }) });
    running.current = false;
    pending.current = false;
    setBusy(false);
    if (!answer.ok) {
      if (answer.trouble.kind === 'invalid-url') {
        setUrlError(answer.trouble.message);
        urlField.current?.focus();
        return;
      }
      setNote(troubleText(answer.trouble, editing ? 'save the webhook' : 'make the webhook'));
      return;
    }
    if ('secret' in answer.value) onCreated(answer.value);
    else onSaved(answer.value);
  };

  return (
    <form noValidate onSubmit={(event) => void submit(event)} aria-busy={busy || undefined} className="flex flex-col">
      <Dialog.Title className="text-section text-text-primary">
        {editing ? 'Edit webhook' : 'Create webhook'}
      </Dialog.Title>
      <Dialog.Description className="mt-2 text-reading text-text-secondary">
        {chat
          ? 'Thrustq posts a short message to the channel when something happens. Everyone in the channel reads it.'
          : 'Thrustq sends a signed request to this address when something happens. It acts with the visibility of the owner who made it.'}
      </Dialog.Description>
      <div className="mt-4 flex flex-col gap-4">
        {!editing && (
          <div className="flex flex-col gap-1.5">
            <span className="text-small-medium text-text-secondary">Format</span>
            <SegmentedControl
              label="Format"
              options={FORMAT_CHOICES}
              value={format}
              onValueChange={setFormat}
              className="self-start"
            />
          </div>
        )}
        <Field
          label="URL"
          error={urlError}
          hint={
            !chat
              ? 'The address that receives the requests. https only, with no username or password.'
              : editing
                ? 'Leave empty to keep the current address.'
                : CHAT_URL_HINTS[format]
          }
        >
          <TextInput
            ref={urlField}
            type="url"
            value={url}
            maxLength={2048}
            autoComplete="off"
            spellCheck={false}
            autoFocus
            readOnly={busy}
            onChange={(event) => {
              setUrl(event.target.value);
              setUrlError(undefined);
            }}
          />
        </Field>
        <fieldset className="m-0 flex min-w-0 flex-col gap-2 border-0 p-0">
          <legend className="mb-1.5 p-0 text-small-medium text-text-secondary">Events</legend>
          {EVENT_GROUPS.map((group) => (
            <fieldset key={group} className="m-0 flex min-w-0 flex-col gap-2 border-0 p-0">
              <legend className="mb-1.5 p-0 text-small text-text-tertiary">{group}</legend>
              {EVENT_CHOICES.filter((choice) => choice.group === group).map((choice) => (
                <Checkbox
                  key={choice.value}
                  label={choice.label}
                  description={choice.hint}
                  checked={events.includes(choice.value)}
                  onChange={(event) => toggle(choice.value, event.target.checked)}
                />
              ))}
            </fieldset>
          ))}
          <Fold outer="-mt-2" className="pt-2">
            {eventsError ? (
              <p role="alert" className="m-0 text-small text-danger-text">
                {eventsError}
              </p>
            ) : null}
          </Fold>
        </fieldset>
        <div className="flex flex-col gap-1.5">
          <span className="text-small-medium text-text-secondary">Send</span>
          <SegmentedControl
            label="Send"
            options={SCOPE_OPTIONS}
            value={scope}
            onValueChange={setScope}
            className="self-start"
          />
          <Fold outer="-mt-1.5" className="pt-1.5">
            {scope === 'team' ? (
              <Field label="Team">
                <TeamSelect teams={teams} value={chosenTeam} onChange={setTeamId} disabled={busy} />
              </Field>
            ) : null}
          </Fold>
        </div>
        {chat && (
          <Checkbox
            label="Include private projects"
            description="Titles and text from private projects and private teams are posted to the channel too."
            checked={includePrivate}
            onChange={(event) => setIncludePrivate(event.target.checked)}
          />
        )}
      </div>
      <Fold className="pt-4">
        {note ? (
          <p role="alert" className="m-0 text-small text-danger-text">
            {note}
          </p>
        ) : null}
      </Fold>
      <div className="mt-6 flex items-center justify-end gap-2">
        <Button type="button" variant="secondary" onClick={onCancel} aria-disabled={busy}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" aria-disabled={busy} aria-busy={busy || undefined}>
          {editing ? 'Save' : 'Create webhook'}
        </Button>
      </div>
    </form>
  );
}

function RotateStep({
  webhook,
  pending,
  onCancel,
  onRotated,
}: {
  webhook: Webhook;
  pending: RefObject<boolean>;
  onCancel: () => void;
  onRotated: (made: WebhookWithSecret) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | undefined>();
  const running = useRef(false);

  const rotate = async () => {
    if (running.current) return;
    running.current = true;
    pending.current = true;
    setBusy(true);
    setNote(undefined);
    const answer = await rotateWebhookSecret(webhook.id);
    running.current = false;
    pending.current = false;
    setBusy(false);
    if (!answer.ok) {
      setNote(troubleText(answer.trouble, 'rotate the secret'));
      return;
    }
    onRotated(answer.value);
  };

  return (
    <div aria-busy={busy || undefined} className="flex flex-col">
      <Dialog.Title className="text-section text-text-primary">
        Rotate the secret of {hostOf(webhook.url)}?
      </Dialog.Title>
      <Dialog.Description className="mt-2 text-reading text-text-secondary">
        The current secret stops signing at once, also for an event that is being retried. Change it at the receiver
        right after you copy the new one.
      </Dialog.Description>
      <Fold className="pt-4">
        {note ? (
          <p role="alert" className="m-0 text-small text-danger-text">
            {note}
          </p>
        ) : null}
      </Fold>
      <div className="mt-6 flex items-center justify-end gap-2">
        <Button type="button" variant="secondary" onClick={onCancel} aria-disabled={busy} autoFocus>
          Cancel
        </Button>
        <Button
          type="button"
          variant="primary"
          onClick={() => void rotate()}
          aria-disabled={busy}
          aria-busy={busy || undefined}
        >
          Rotate secret
        </Button>
      </div>
    </div>
  );
}

function Reveal({ fresh, rotated, onDone }: { fresh: WebhookWithSecret; rotated: boolean; onDone: () => void }) {
  const [copied, setCopied] = useState(false);
  const [refused, setRefused] = useState(false);
  const field = useRef<HTMLInputElement>(null);

  // Focus on the secret, selected: Ctrl+C works without the button.
  useEffect(() => {
    field.current?.focus();
    field.current?.select();
  }, []);

  const copy = async () => {
    const ok = await copyText(fresh.secret);
    setCopied(ok);
    setRefused(!ok);
    if (!ok) field.current?.select();
  };

  return (
    <div className={cx(arrival, 'flex flex-col')}>
      <Dialog.Title className="text-section text-text-primary">
        {rotated ? 'New secret for' : 'Secret for'} {hostOf(fresh.webhook.url)}
      </Dialog.Title>
      <Dialog.Description className="mt-2 text-reading text-text-secondary">
        Copy it now. You won’t be able to see it again. The receiver uses it to check that a request came from Thrustq.
      </Dialog.Description>
      <div className="mt-4 flex items-center gap-2">
        <input
          ref={field}
          readOnly
          aria-label="Signing secret"
          value={fresh.secret}
          spellCheck={false}
          autoComplete="off"
          onFocus={(event) => event.currentTarget.select()}
          className={cx('h-input min-w-0 flex-1 rounded-control px-4 font-mono text-small', textControlEdge)}
        />
        <Button type="button" variant="secondary" icon={copied ? IconCheck : IconCopy} onClick={() => void copy()}>
          {copied ? 'Copied' : 'Copy'}
        </Button>
      </div>
      <Fold className="pt-2">
        {refused ? (
          <p role="status" className="m-0 text-small text-text-secondary">
            Your browser blocked copying. Copy the secret above by hand.
          </p>
        ) : null}
      </Fold>
      <div className="mt-6 flex justify-end">
        <Button type="button" variant="primary" onClick={onDone}>
          Done
        </Button>
      </div>
    </div>
  );
}

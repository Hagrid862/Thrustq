'use client';

import { Dialog } from '@base-ui/react/dialog';
import { IconCheck, IconCopy } from '@tabler/icons-react';
import type { Webhook, WebhookEvent, WebhookFormat, WebhookWithSecret } from '@thrustq/shared';
import { type FormEvent, type RefObject, useEffect, useRef, useState } from 'react';
import { coarsePointer } from '../lib/coarse-pointer';
import { cx } from '../lib/cx';
import { copyText } from '../lib/invitation/invite';
import { useTeams } from '../lib/store';
import { toast } from '../lib/toast';
import { useMoreBelow } from '../lib/use-more-below';
import { useShowProblem } from '../lib/use-show-problem';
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
import { Button } from './button';
import { Checkbox } from './checkbox';
import { DialogPopup } from './dialog-popup';
import { Field } from './field';
import { scrimClass } from './overlay';
import { SegmentedControl } from './segmented-control';
import { Select } from './select';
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
  return (
    <Dialog.Root
      open={state !== null}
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
        <DialogPopup
          finalFocus={returnFocus}
          className="flex max-h-[calc(100dvh-var(--space-48))] w-560 flex-col overflow-y-auto p-16"
        >
          {state && (
            <Steps state={state} revealing={revealing} pending={pending} onClose={onClose} onChanged={onChanged} />
          )}
        </DialogPopup>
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
  const { ref: fields, more, scrolled, onScroll } = useMoreBelow<HTMLDivElement>();
  const showProblem = useShowProblem(fields);
  const teamField = useRef<HTMLDivElement>(null);
  // Set when the person picks "One team": the select appears under the fold, with a team already chosen.
  const showTeam = useRef(false);
  useEffect(() => {
    if (scope !== 'team' || !showTeam.current) return;
    showTeam.current = false;
    teamField.current?.scrollIntoView?.({ block: 'nearest' });
  }, [scope]);
  const running = useRef(false);

  const chosenTeam = teams.find((team) => team.id === teamId)?.id ?? teams[0]?.id ?? teamId;
  const editing = webhook !== undefined;

  const toggle = (event: WebhookEvent, on: boolean) => {
    if (busy) return;
    setEvents((current) => (on ? [...current, event] : current.filter((entry) => entry !== event)));
    setEventsError(undefined);
  };
  /** Every event of one kind of thing at once, on or off. */
  const toggleAll = (group: readonly WebhookEvent[], on: boolean) => {
    if (busy) return;
    setEvents((current) => [...current.filter((entry) => !group.includes(entry)), ...(on ? group : [])]);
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
      showProblem();
      return;
    }
    if (events.length === 0) {
      setEventsError('Choose at least one event.');
      showProblem();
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
        showProblem();
        return;
      }
      setNote(troubleText(answer.trouble, editing ? 'save the webhook' : 'make the webhook'));
      return;
    }
    if ('secret' in answer.value) onCreated(answer.value);
    else onSaved(answer.value);
  };

  return (
    <form
      noValidate
      onSubmit={(event) => void submit(event)}
      aria-busy={busy || undefined}
      className="flex min-h-0 flex-col"
    >
      <Dialog.Title className="text-section text-text-primary">
        {editing ? 'Edit webhook' : 'Create webhook'}
      </Dialog.Title>
      {/* Only this part scrolls, so Cancel and the submit stay in sight. The side padding keeps the focus rings whole,
          and a line at the head or the foot says there is more that way, while there is: no row is washed out as if it
          were off. */}
      <div
        ref={fields}
        onScroll={onScroll}
        data-more={more || undefined}
        data-scrolled={scrolled || undefined}
        className="relative -mx-16 mt-8 flex min-h-0 scroll-py-4 flex-col gap-16 overflow-y-auto border-y border-transparent px-16 pb-8 data-more:border-b-border-default data-scrolled:border-t-border-default"
      >
        <Dialog.Description className="m-0 text-reading text-text-secondary">
          {chat
            ? 'Thrustq posts a short message to the channel when something happens. Everyone in the channel reads it.'
            : 'Thrustq sends a signed request to this address when something happens. It acts with the visibility of the owner who made it.'}
        </Dialog.Description>
        {!editing && (
          <div className="flex flex-col gap-6">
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
            autoFocus={!coarsePointer()}
            readOnly={busy}
            onChange={(event) => {
              setUrl(event.target.value);
              setUrlError(undefined);
            }}
          />
        </Field>
        <fieldset className="m-0 flex min-w-0 flex-col gap-8 border-0 p-0 max-md:gap-32">
          <legend className="mb-6 p-0 text-small-medium text-text-secondary">Events</legend>
          {EVENT_GROUPS.map((group) => {
            const choices = EVENT_CHOICES.filter((choice) => choice.group === group);
            const values = choices.map((choice) => choice.value);
            const all = values.every((value) => events.includes(value));
            const action = all ? 'Clear all' : 'Select all';
            return (
              <fieldset key={group} className="m-0 min-w-0 border-0 p-0">
                <legend className="sr-only">{group}</legend>
                <div className="mb-6 flex min-h-button-sm items-center justify-between gap-8 border-b border-border-default pb-4">
                  <span aria-hidden className="text-small-medium text-text-primary">
                    {group}
                  </span>
                  <Button
                    type="button"
                    variant="text"
                    size="small"
                    className="-mr-6 max-md:min-h-36"
                    aria-label={`${action} ${group.toLowerCase()} events`}
                    aria-disabled={busy || undefined}
                    onClick={() => toggleAll(values, !all)}
                  >
                    {action}
                  </Button>
                </div>
                {/* Two columns where there is room, so every event is in sight without scrolling. */}
                <div className="grid gap-8 max-md:gap-24 md:grid-cols-2 md:gap-x-16">
                  {choices.map((choice) => (
                    <Checkbox
                      key={choice.value}
                      label={choice.label}
                      description={choice.hint}
                      checked={events.includes(choice.value)}
                      onChange={(event) => toggle(choice.value, event.target.checked)}
                    />
                  ))}
                </div>
              </fieldset>
            );
          })}
          {eventsError && (
            <p role="alert" className="m-0 text-small text-danger-text">
              {eventsError}
            </p>
          )}
        </fieldset>
        <div className="flex flex-col gap-6">
          <span className="text-small-medium text-text-secondary">Send</span>
          <SegmentedControl
            label="Send"
            options={SCOPE_OPTIONS}
            value={scope}
            onValueChange={(next) => {
              showTeam.current = next === 'team';
              setScope(next);
            }}
            className="self-start"
          />
          {scope === 'team' && (
            <div ref={teamField}>
              <Field label="Team">
                <Select value={chosenTeam} onChange={(event) => setTeamId(event.target.value)} disabled={busy}>
                  {teams.map((team) => (
                    <option key={team.id} value={team.id}>
                      {team.name}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
          )}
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
      {note && (
        <p role="alert" className="mt-16 mb-0 text-small text-danger-text">
          {note}
        </p>
      )}
      <div className="mt-12 flex shrink-0 items-center justify-end gap-8">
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
      <Dialog.Description className="mt-8 text-reading text-text-secondary">
        The current secret stops signing at once, also for an event that is being retried. Change it at the receiver
        right after you copy the new one.
      </Dialog.Description>
      {note && (
        <p role="alert" className="mt-16 mb-0 text-small text-danger-text">
          {note}
        </p>
      )}
      <div className="mt-16 flex items-center justify-end gap-8">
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
    <div className="flex flex-col">
      <Dialog.Title className="text-section text-text-primary">
        {rotated ? 'New secret for' : 'Secret for'} {hostOf(fresh.webhook.url)}
      </Dialog.Title>
      <Dialog.Description className="mt-8 text-reading text-text-secondary">
        Copy it now. You won’t be able to see it again. The receiver uses it to check that a request came from Thrustq.
      </Dialog.Description>
      <div className="mt-16 flex items-center gap-8">
        <input
          ref={field}
          readOnly
          aria-label="Signing secret"
          value={fresh.secret}
          spellCheck={false}
          autoComplete="off"
          onFocus={(event) => event.currentTarget.select()}
          className={cx('h-input min-w-0 flex-1 px-8 font-mono max-md:h-44', textControlEdge, 'text-small')}
        />
        <Button
          type="button"
          variant="secondary"
          icon={copied ? IconCheck : IconCopy}
          className="min-h-input max-md:h-44"
          onClick={() => void copy()}
        >
          {copied ? 'Copied' : 'Copy'}
        </Button>
      </div>
      {refused && (
        <p role="status" className="mt-8 mb-0 text-small text-text-secondary">
          Your browser blocked copying. Copy the secret above by hand.
        </p>
      )}
      <div className="mt-16 flex justify-end">
        <Button type="button" onClick={onDone}>
          Done
        </Button>
      </div>
    </div>
  );
}

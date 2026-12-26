'use client';

import { Dialog } from '@base-ui/react/dialog';
import { IconCalendar, IconUser } from '@tabler/icons-react';
import { type InitiativeStatus, nameSchema } from '@thrustq/shared';
import { type FormEvent, type RefObject, useEffect, useRef, useState } from 'react';
import { dueLabel } from '../lib/board/format-due';
import { cx } from '../lib/cx';
import { initiativeFailureText } from '../lib/initiative/initiative-mutations';
import { INITIATIVE_STATUSES, initiativeStatusNames, initiativeStatusShapes } from '../lib/initiative/status';
import { uuid7 } from '../lib/local-db/uuid7';
import { mutationOutcome } from '../lib/project/overview';
import { personLabel, useUser } from '../lib/store';
import { useConnectionGuard, useSyncEngine, useSyncIdentity } from '../lib/sync/provider';
import { useNeedsConnectionText } from '../lib/sync/use-needs-connection-text';
import { toast } from '../lib/toast';
import { useReturnFocus } from '../lib/use-return-focus';
import { useShowProblem } from '../lib/use-show-problem';
import { Avatar } from './avatar';
import { Button } from './button';
import { DateChoice } from './date-picker';
import { Field } from './field';
import { Icon } from './icon';
import { levelThree, modalMotion, scrimClass } from './overlay';
import { useOwnerChoices } from './owner-choices';
import { Picker } from './picker';
import { personOfValue, personSections, valueOfPerson } from './property-rows';
import { StatusIcon } from './status-icon';
import { TextInput } from './text-input';

export type CreateInitiativeDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The server took it. The row arrives with the next pull. */
  onCreated: (initiativeId: string) => void;
  /** Creates a sub-initiative (#810) of this one. */
  parentId?: string;
};

/**
 * The form of a new initiative (#709): its name, status, owner and target date. It needs a connection. As the project's
 * form: `Esc` and Cancel wait while the mutation runs; if the connection drops meanwhile the person may close the dialog,
 * the queued mutation still runs, and nothing opens by itself then.
 */
export function CreateInitiativeDialog({ open, onOpenChange, onCreated, parentId }: CreateInitiativeDialogProps) {
  // Set by the form while a running mutation holds the dialog open.
  const locked = useRef(false);
  const returnFocus = useReturnFocus(open);
  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next, details) => {
        if (!next && locked.current) details.cancel();
        else onOpenChange(next);
      }}
      disablePointerDismissal
    >
      <Dialog.Portal>
        <Dialog.Backdrop className={scrimClass} />
        <Dialog.Popup
          aria-modal="true"
          finalFocus={returnFocus}
          className={cx(
            levelThree,
            modalMotion,
            'fixed top-1/2 left-1/2 z-50 flex max-h-[calc(100dvh-var(--space-16))] w-400 max-w-[calc(100vw-var(--space-16))] -translate-1/2 flex-col overflow-y-auto rounded-12 p-16',
          )}
        >
          <Form locked={locked} onClose={() => onOpenChange(false)} onCreated={onCreated} parentId={parentId} />
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function Form({
  locked,
  onClose,
  onCreated,
  parentId,
}: {
  locked: RefObject<boolean>;
  onClose: () => void;
  onCreated: (initiativeId: string) => void;
  parentId: string | undefined;
}) {
  const engine = useSyncEngine();
  const me = useSyncIdentity()?.userId ?? null;
  const { online } = useConnectionGuard();
  const needsConnection = useNeedsConnectionText();
  const lostNote = useNeedsConnectionText("Connection lost. The initiative is created when you're back online.");
  const [name, setName] = useState('');
  const [status, setStatus] = useState<InitiativeStatus>('planned');
  const [ownerId, setOwner] = useState(me);
  const [targetDate, setTargetDate] = useState<string | null>(null);
  const people = useOwnerChoices();
  const owner = useUser(ownerId);
  const ownerName = owner ? personLabel(owner) : 'No owner';
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);
  // The state updates after the render; the ref stops a second submit in the same tick.
  const sending = useRef(false);
  const fields = useRef<HTMLDivElement>(null);
  const showProblem = useShowProblem(fields);

  const lostConnection = pending && !online;
  const unavailable = !online && !pending;
  const note = lostConnection ? lostNote : unavailable && needsConnection;
  const held = pending && !lostConnection;
  useEffect(() => {
    locked.current = held;
    return () => {
      locked.current = false;
    };
  }, [locked, held]);
  // Closed before the answer came: nothing navigates then.
  const dismissed = useRef(false);
  useEffect(() => {
    dismissed.current = false;
    return () => {
      dismissed.current = true;
    };
  }, []);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (sending.current || unavailable) return;
    if (!nameSchema.safeParse(name).success) {
      setError(name.trim() === '' ? 'Enter a name.' : 'Use 80 characters or fewer.');
      showProblem();
      return;
    }
    sending.current = true;
    setPending(true);
    const id = uuid7();
    const outcome = await mutationOutcome(engine, 'initiative.create', {
      id,
      name: name.trim(),
      status,
      owner_id: ownerId,
      target_date: targetDate,
      ...(parentId && { parent_id: parentId }),
    });
    sending.current = false;
    setPending(false);
    const failure = initiativeFailureText(outcome, 'initiative.create');
    if (failure) {
      toast(failure);
      return;
    }
    if (dismissed.current) return;
    onClose();
    // Another tab sent it; its effect, if any, arrives with the pull. Nothing to open yet.
    if (outcome.status !== 'elsewhere') onCreated(id);
  };

  return (
    <form noValidate onSubmit={submit} aria-busy={pending} className="flex min-h-0 flex-col">
      <Dialog.Title className="text-section text-text-primary">
        {parentId ? 'New sub-initiative' : 'New initiative'}
      </Dialog.Title>
      {/* Only this part scrolls, so Cancel and the submit stay in sight. The side padding keeps the focus rings whole. */}
      <div ref={fields} className="relative -mx-16 mt-8 min-h-0 scroll-py-4 overflow-y-auto px-16 pb-4">
        <Dialog.Description className="m-0 text-reading text-text-secondary">
          A goal that groups projects. Every member of the workspace sees it.
        </Dialog.Description>
        <div className="mt-16 flex flex-col gap-16">
          <Field label="Name" error={error}>
            <TextInput
              name="name"
              autoComplete="off"
              value={name}
              onChange={(event) => {
                setName(event.target.value);
                setError(undefined);
              }}
              readOnly={pending}
              autoFocus
            />
          </Field>
          <div className="flex flex-wrap items-center gap-8">
            <Picker
              label="Status"
              placeholder="Set status…"
              items={INITIATIVE_STATUSES.map((value) => ({
                value,
                label: initiativeStatusNames[value],
                leading: <StatusIcon status={initiativeStatusShapes[value]} />,
              }))}
              value={status}
              onValueChange={(value) => value !== null && setStatus(value as InitiativeStatus)}
              trigger={
                <Button size="small" aria-label={`Status: ${initiativeStatusNames[status]}`}>
                  <StatusIcon status={initiativeStatusShapes[status]} />
                  {initiativeStatusNames[status]}
                </Button>
              }
            />
            <Picker
              label="Owner"
              placeholder="Set owner…"
              items={personSections(people, 'No owner')}
              value={valueOfPerson(ownerId)}
              onValueChange={(value) => value !== null && setOwner(personOfValue(value))}
              trigger={
                <Button size="small" aria-label={`Owner: ${ownerName}`} className="min-w-0 max-w-200">
                  {owner ? (
                    <Avatar name={ownerName} userId={owner.id} size={16} aria-hidden />
                  ) : (
                    <Icon as={IconUser} className="text-text-secondary" />
                  )}
                  <span className="truncate">{ownerName}</span>
                </Button>
              }
            />
            <DateChoice
              label="Target date"
              value={targetDate}
              onPick={setTargetDate}
              clearLabel="No target date"
              trigger={
                <Button
                  size="small"
                  icon={IconCalendar}
                  aria-label={`Target date: ${targetDate ? dueLabel(targetDate) : 'none'}`}
                >
                  {targetDate ? dueLabel(targetDate) : 'Target date'}
                </Button>
              }
            />
          </div>
        </div>
      </div>
      <div className="mt-12 flex shrink-0 items-center justify-end gap-8">
        {note && (
          <p role={lostConnection ? 'status' : undefined} className="mr-auto text-small text-text-tertiary">
            {note}
          </p>
        )}
        <Button
          aria-disabled={held ? true : undefined}
          onClick={() => {
            if (held) return;
            dismissed.current = true;
            onClose();
          }}
        >
          {lostConnection ? 'Close' : 'Cancel'}
        </Button>
        <Button type="submit" variant="primary" aria-disabled={pending || unavailable ? true : undefined}>
          Create initiative
        </Button>
      </div>
    </form>
  );
}

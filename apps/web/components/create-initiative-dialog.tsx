'use client';

import { Dialog } from '@base-ui/react/dialog';
import { type InitiativeStatus, nameSchema } from '@thrustq/shared';
import { type FormEvent, type RefObject, useEffect, useRef, useState } from 'react';
import { toLocalInput } from '../lib/inbox/times';
import { initiativeFailureText } from '../lib/initiative/initiative-mutations';
import { INITIATIVE_STATUSES, initiativeStatusNames } from '../lib/initiative/status';
import { uuid7 } from '../lib/local-db/uuid7';
import { mutationOutcome } from '../lib/project/overview';
import { useConnectionGuard, useSyncEngine, useSyncIdentity } from '../lib/sync/provider';
import { useNeedsConnectionText } from '../lib/sync/use-needs-connection-text';
import { toast } from '../lib/toast';
import { Appear } from './appear';
import { Button } from './button';
import { DateInput } from './date-input';
import { DropdownSelect } from './dropdown-select';
import { Field } from './field';
import { formDialog, scrimClass } from './overlay';
import { OwnerSelect } from './owner-select';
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
        <Dialog.Popup aria-modal="true" className={formDialog}>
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
  const [targetDate, setTargetDate] = useState<Date | null>(null);
  const targetInput = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);
  // The state updates after the render; the ref stops a second submit in the same tick.
  const sending = useRef(false);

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
      return;
    }
    // Text that is no date stays in its field, which says so.
    if (targetInput.current?.validity.valid === false) {
      targetInput.current.focus();
      return;
    }
    // A year still being typed reads as `0027`.
    if (targetDate && targetDate.getFullYear() < 1000) {
      toast('Enter a full year for the target date.');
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
      target_date: targetDate && toLocalInput(targetDate).slice(0, 10),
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
    <form noValidate onSubmit={submit} aria-busy={pending} className="flex flex-col">
      <Dialog.Title className="text-section text-text-primary">
        {parentId ? 'New sub-initiative' : 'New initiative'}
      </Dialog.Title>
      <Dialog.Description className="mt-2 text-reading text-text-secondary">
        A goal that groups projects. Every member of the workspace sees it.
      </Dialog.Description>
      <div className="mt-4 flex flex-col gap-4">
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
        <Field label="Status">
          <DropdownSelect
            value={status}
            onValueChange={(value) => setStatus(value as InitiativeStatus)}
            options={INITIATIVE_STATUSES.map((value) => ({ value, label: initiativeStatusNames[value] }))}
          />
        </Field>
        <Field label="Owner">
          <OwnerSelect value={ownerId} onChange={setOwner} />
        </Field>
        <Field label="Target date">
          <DateInput ref={targetInput} value={targetDate} onValueChange={setTargetDate} />
        </Field>
      </div>
      <div className="mt-6 flex items-center justify-end gap-2">
        <Appear>
          {Boolean(note) && (
            <p
              role={lostConnection ? 'status' : undefined}
              className="mr-auto motion-fade text-small text-text-tertiary"
            >
              {note}
            </p>
          )}
        </Appear>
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

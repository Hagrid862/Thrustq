'use client';

import { Dialog } from '@base-ui/react/dialog';
import { type InitiativeStatus, nameSchema } from '@thrustq/shared';
import { type FormEvent, useRef, useState } from 'react';
import { cx } from '../lib/cx';
import { sendInitiativeMutation } from '../lib/initiative/initiative-mutations';
import { INITIATIVE_STATUSES, initiativeStatusNames } from '../lib/initiative/status';
import { uuid7 } from '../lib/local-db/uuid7';
import { useConnectionGuard, useSyncEngine, useSyncIdentity } from '../lib/sync/provider';
import { toast } from '../lib/toast';
import { Button } from './button';
import { Field } from './field';
import { levelThree, modalMotion, scrimClass } from './overlay';
import { OwnerSelect } from './owner-select';
import { Select } from './select';
import { TextInput } from './text-input';

export type CreateInitiativeDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The server took it, and the pull brought the row. */
  onCreated: (initiativeId: string) => void;
};

/** The form of a new initiative (#709): its name, status, owner and target date. It needs a connection. */
export function CreateInitiativeDialog({ open, onOpenChange, onCreated }: CreateInitiativeDialogProps) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange} disablePointerDismissal>
      <Dialog.Portal>
        <Dialog.Backdrop className={scrimClass} />
        <Dialog.Popup
          aria-modal="true"
          className={cx(
            levelThree,
            modalMotion,
            'fixed top-1/2 left-1/2 z-50 w-400 max-w-[calc(100vw-var(--space-16))] -translate-1/2 rounded-12 p-24',
          )}
        >
          <Form onClose={() => onOpenChange(false)} onCreated={onCreated} />
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function Form({ onClose, onCreated }: { onClose: () => void; onCreated: (initiativeId: string) => void }) {
  const engine = useSyncEngine();
  const me = useSyncIdentity()?.userId ?? null;
  const { unavailable } = useConnectionGuard();
  const [name, setName] = useState('');
  const [status, setStatus] = useState<InitiativeStatus>('planned');
  const [ownerId, setOwner] = useState(me);
  const [targetDate, setTargetDate] = useState('');
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);
  // The state updates after the render; the ref stops a second submit in the same tick.
  const sending = useRef(false);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (sending.current || unavailable) return;
    if (!nameSchema.safeParse(name).success) {
      setError(name.trim() === '' ? 'Enter a name.' : 'Use 80 characters or fewer.');
      return;
    }
    sending.current = true;
    setPending(true);
    const id = uuid7();
    const failure = await sendInitiativeMutation(engine, 'initiative.create', {
      id,
      name: name.trim(),
      status,
      owner_id: ownerId,
      target_date: targetDate || null,
    });
    sending.current = false;
    setPending(false);
    if (failure) {
      toast(failure);
      return;
    }
    onClose();
    onCreated(id);
  };

  return (
    <form noValidate onSubmit={submit} aria-busy={pending} className="flex flex-col">
      <Dialog.Title className="text-section text-text-primary">New initiative</Dialog.Title>
      <Dialog.Description className="mt-8 text-reading text-text-secondary">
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
        <Field label="Status">
          <Select value={status} onChange={(event) => setStatus(event.target.value as InitiativeStatus)}>
            {INITIATIVE_STATUSES.map((value) => (
              <option key={value} value={value}>
                {initiativeStatusNames[value]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Owner">
          <OwnerSelect value={ownerId} onChange={setOwner} />
        </Field>
        <Field label="Target date">
          <TextInput type="date" value={targetDate} onChange={(event) => setTargetDate(event.target.value)} />
        </Field>
      </div>
      {unavailable && <p className="mt-16 text-small text-text-tertiary">{unavailable}</p>}
      <div className="mt-24 flex justify-end gap-8">
        <Button onClick={onClose}>Cancel</Button>
        <Button type="submit" variant="primary" aria-disabled={pending || unavailable ? true : undefined}>
          Create initiative
        </Button>
      </div>
    </form>
  );
}

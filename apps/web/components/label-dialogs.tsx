'use client';

import { Dialog } from '@base-ui/react/dialog';
import {
  LABEL_DESCRIPTION_MAX_LENGTH,
  type LabelColor,
  labelColorSchema,
  nameSchema,
  type SyncRow,
} from '@thrustq/shared';
import { type FormEvent, type RefObject, useRef, useState } from 'react';
import { coarsePointer } from '../lib/coarse-pointer';
import { sendLabelChange } from '../lib/labels/actions';
import { uuid7 } from '../lib/local-db/uuid7';
import { useConnectionGuard, useSyncEngine } from '../lib/sync/provider';
import { useNeedsConnectionText } from '../lib/sync/use-needs-connection-text';
import { Button } from './button';
import { ColorSwatches, colorName } from './color-swatches';
import { DialogPopup } from './dialog-popup';
import { Field } from './field';
import { LabelDot } from './label-chip';
import { nextLabelColor } from './labels-picker';
import { scrimClass } from './overlay';
import { Picker } from './picker';
import { SelectTrigger } from './select';
import { TextInput } from './text-input';

/** What the dialog makes or changes. */
export type LabelFormTarget = { kind: 'new-label' } | { kind: 'new-group' } | { kind: 'edit'; label: SyncRow<'label'> };

/** The choice of the group picker that leaves the label in no group. */
const NO_GROUP = 'none';

type DialogProps = {
  onClose: () => void;
  /** Where focus goes on close: the button that opened it may be a menu item that is gone by then. */
  returnFocus?: RefObject<HTMLElement | null>;
  title: string;
  children: React.ReactNode;
};

/** A modal that is open while it is mounted. */
function LabelDialog({ onClose, returnFocus, title, children }: DialogProps) {
  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()} disablePointerDismissal>
      <Dialog.Portal>
        <Dialog.Backdrop className={scrimClass} />
        <DialogPopup
          finalFocus={returnFocus}
          className="w-400 p-16 max-h-[calc(100dvh-var(--space-16))] overflow-y-auto wrap-anywhere"
        >
          <Dialog.Title className="text-section text-text-primary">{title}</Dialog.Title>
          {children}
        </DialogPopup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** The buttons under a form, with why it can't be sent. */
function Actions({
  verb,
  pending,
  note,
  onCancel,
}: {
  verb: string;
  pending: boolean;
  note?: string;
  onCancel: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center justify-end gap-8">
      {note && <p className="mr-auto text-small text-text-tertiary">{note}</p>}
      <Button variant="secondary" onClick={onCancel}>
        Cancel
      </Button>
      <Button type="submit" variant="primary" aria-disabled={pending || note ? true : undefined} aria-busy={pending}>
        {verb}
      </Button>
    </div>
  );
}

/** New label, New group and Edit (#697): one form. Online only; it stays open with the reason when refused. */
export function LabelFormDialog({
  target,
  labels,
  onClose,
  returnFocus,
}: {
  target: LabelFormTarget;
  /** Every label and group of the workspace. */
  labels: readonly SyncRow<'label'>[];
  onClose: () => void;
  returnFocus?: RefObject<HTMLElement | null>;
}) {
  const engine = useSyncEngine();
  const { online } = useConnectionGuard();
  const needsConnection = useNeedsConnectionText();
  const existing = target.kind === 'edit' ? target.label : undefined;
  const group = target.kind === 'new-group' || existing?.is_group === true;
  const [name, setName] = useState(existing?.name ?? '');
  const [description, setDescription] = useState(existing?.description ?? '');
  const [color, setColor] = useState<LabelColor>(existing?.color ?? nextLabelColor(labels.length));
  const [parentId, setParentId] = useState(existing?.parent_id ?? null);
  const [nameError, setNameError] = useState<string>();
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);
  const sending = useRef(false);
  const groups = labels.filter((label) => label.is_group);
  const groupName = groups.find((entry) => entry.id === parentId)?.name ?? 'No group';
  const noun = group ? 'group' : 'label';
  const title = existing ? `Edit ${noun}` : `New ${noun}`;

  const send = () => {
    if (!engine) return null;
    const parsed = { name: name.trim(), description: description.trim() };
    if (!existing) {
      return sendLabelChange(engine, 'label.create', {
        id: uuid7(),
        name: parsed.name,
        color,
        ...(parsed.description ? { description: parsed.description } : {}),
        ...(group ? { is_group: true } : parentId ? { parent_id: parentId } : {}),
      });
    }
    // Only what was changed is sent, so it doesn't undo somebody else's change of another field.
    const change = {
      ...(parsed.name === existing.name ? {} : { name: parsed.name }),
      ...(parsed.description === existing.description ? {} : { description: parsed.description }),
      ...(color === existing.color ? {} : { color }),
      ...(group || parentId === existing.parent_id ? {} : { parent_id: parentId }),
    };
    if (Object.keys(change).length === 0) return Promise.resolve(null);
    return sendLabelChange(engine, 'label.update', { label_id: existing.id, ...change });
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (sending.current || !online) return;
    if (!nameSchema.safeParse(name).success) {
      setNameError(name.trim() === '' ? 'Enter a name.' : 'Use 80 characters or fewer.');
      return;
    }
    const request = send();
    if (!request) return;
    sending.current = true;
    setPending(true);
    setError(undefined);
    const problem = await request;
    sending.current = false;
    setPending(false);
    if (problem === null) onClose();
    else setError(problem);
  };

  return (
    <LabelDialog title={title} onClose={onClose} returnFocus={returnFocus}>
      <form noValidate onSubmit={submit} className="mt-16 flex flex-col gap-16">
        <Field label="Name" error={nameError}>
          <TextInput
            autoComplete="off"
            autoFocus={!coarsePointer()}
            value={name}
            onChange={(event) => {
              setName(event.target.value);
              setNameError(undefined);
              setError(undefined);
            }}
          />
        </Field>
        <Field label="Description (optional)">
          <TextInput
            autoComplete="off"
            maxLength={LABEL_DESCRIPTION_MAX_LENGTH}
            value={description}
            onChange={(event) => setDescription(event.target.value)}
          />
        </Field>
        <ColorSwatches
          swatches={labelColorSchema.options.map((value) => ({ value, name: colorName(value), color: value }))}
          value={color}
          onChange={setColor}
        />
        <div className="flex flex-col gap-8 empty:hidden">
          {!group && (groups.length > 0 || parentId) && (
            <Picker
              label="Group"
              items={[
                { value: NO_GROUP, label: 'No group' },
                ...groups.map((entry) => ({ value: entry.id, label: entry.name })),
              ]}
              value={parentId ?? NO_GROUP}
              onValueChange={(value) => setParentId(value === NO_GROUP ? null : value)}
              trigger={
                <SelectTrigger caption="Group" aria-label={`Group: ${groupName}`} className="w-full">
                  {groupName}
                </SelectTrigger>
              }
            />
          )}
        </div>
        {error && (
          <p role="alert" className="text-small text-danger-text">
            {error}
          </p>
        )}
        <Actions
          verb={existing ? 'Save' : `Create ${noun}`}
          pending={pending}
          note={online ? undefined : needsConnection}
          onCancel={onClose}
        />
      </form>
    </LabelDialog>
  );
}

/** "Merge into…" (#697, owners): every issue of this label gets the chosen one, and this label is deleted. */
export function MergeLabelDialog({
  label,
  choices,
  onClose,
  returnFocus,
}: {
  label: SyncRow<'label'>;
  /** The other labels, with the names a picker shows. No group: a group is on no issue. */
  choices: readonly { label: SyncRow<'label'>; name: string }[];
  onClose: () => void;
  returnFocus?: RefObject<HTMLElement | null>;
}) {
  const engine = useSyncEngine();
  const { online } = useConnectionGuard();
  const needsConnection = useNeedsConnectionText();
  const [targetId, setTargetId] = useState<string | null>(null);
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);
  const sending = useRef(false);
  const target = choices.find((choice) => choice.label.id === targetId);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (sending.current || !online || !engine) return;
    if (!target) {
      setError('Choose a label to merge into.');
      return;
    }
    sending.current = true;
    setPending(true);
    setError(undefined);
    const problem = await sendLabelChange(engine, 'label.merge', {
      label_id: label.id,
      into_label_id: target.label.id,
    });
    sending.current = false;
    setPending(false);
    if (problem === null) onClose();
    else setError(problem);
  };

  return (
    <LabelDialog title={`Merge “${label.name}”`} onClose={onClose} returnFocus={returnFocus}>
      <Dialog.Description className="mt-8 text-reading text-text-secondary">
        Every issue with “{label.name}” gets the label you choose, and “{label.name}” is deleted. This can’t be undone.
      </Dialog.Description>
      <form noValidate onSubmit={submit} className="mt-16 flex flex-col gap-16">
        <Picker
          label="Merge into"
          placeholder="Merge into…"
          items={choices.map((choice) => ({
            value: choice.label.id,
            label: choice.name,
            leading: <LabelDot color={choice.label.color} />,
          }))}
          value={targetId}
          onValueChange={(value) => {
            setTargetId(value);
            setError(undefined);
          }}
          trigger={
            <SelectTrigger caption="Into" aria-label={`Into: ${target?.name ?? 'choose a label'}`} className="w-full">
              {target?.name ?? 'Choose a label'}
            </SelectTrigger>
          }
        />
        {error && (
          <p role="alert" className="text-small text-danger-text">
            {error}
          </p>
        )}
        <Actions verb="Merge" pending={pending} note={online ? undefined : needsConnection} onCancel={onClose} />
      </form>
    </LabelDialog>
  );
}

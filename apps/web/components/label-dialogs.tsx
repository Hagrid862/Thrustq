'use client';

import { Dialog } from '@base-ui/react/dialog';
import { IconChevronDown } from '@tabler/icons-react';
import {
  LABEL_DESCRIPTION_MAX_LENGTH,
  type LabelColor,
  labelColorSchema,
  nameSchema,
  type SyncRow,
} from '@thrustq/shared';
import { type FormEvent, type RefObject, useRef, useState } from 'react';
import { sendLabelChange } from '../lib/labels/actions';
import { uuid7 } from '../lib/local-db/uuid7';
import { useConnectionGuard, useSyncEngine } from '../lib/sync/provider';
import { useNeedsConnectionText } from '../lib/sync/use-needs-connection-text';
import { useKeptDialog } from '../lib/use-kept-dialog';
import { Fold } from './appear';
import { Button } from './button';
import { Field } from './field';
import { LabelDot } from './label-chip';
import { nextLabelColor } from './labels-picker';
import { formDialog, scrimClass } from './overlay';
import { Picker } from './picker';
import { TextInput } from './text-input';

/** What the dialog makes or changes. */
export type LabelFormTarget = { kind: 'new-label' } | { kind: 'new-group' } | { kind: 'edit'; label: SyncRow<'label'> };

/** A label another can be merged into, with the name a picker shows. No group: a group is on no issue. */
type LabelChoice = { label: SyncRow<'label'>; name: string };

/** The choice of the group picker that leaves the label in no group. */
const NO_GROUP = 'none';

const colorName = (color: LabelColor) => `${color[0]?.toUpperCase()}${color.slice(1)}`;

const labelDialogTitle = (state: LabelDialogState) => {
  if (state.dialog === 'merge') return `Merge “${state.label.name}”`;
  const { target } = state;
  if (target.kind === 'edit') return target.label.is_group ? 'Edit group' : 'Edit label';
  return target.kind === 'new-group' ? 'New group' : 'New label';
};

/** What the dialog is open for: a form, or "Merge into…". */
export type LabelDialogState =
  | { dialog: 'form'; target: LabelFormTarget }
  | { dialog: 'merge'; label: SyncRow<'label'>; choices: readonly LabelChoice[] };

/** The dialog of the forms below, open while there is a `state`. What it showed stays until it has left. */
export function LabelDialog({
  state,
  labels,
  onClose,
  returnFocus,
}: {
  state: LabelDialogState | null;
  /** Every label and group of the workspace. */
  labels: readonly SyncRow<'label'>[];
  onClose: () => void;
  /** Where focus goes on close: the button that opened it may be a menu item that is gone by then. */
  returnFocus?: RefObject<HTMLElement | null>;
}) {
  const { target, open, opening } = useKeptDialog(state);
  return (
    <Dialog.Root open={open} onOpenChange={(next) => !next && onClose()} disablePointerDismissal>
      <Dialog.Portal>
        <Dialog.Backdrop className={scrimClass} />
        <Dialog.Popup aria-modal="true" finalFocus={returnFocus} className={formDialog}>
          {target && (
            <>
              <Dialog.Title className="text-section text-text-primary">{labelDialogTitle(target)}</Dialog.Title>
              {target.dialog === 'form' ? (
                <LabelForm key={opening} target={target.target} labels={labels} onClose={onClose} />
              ) : (
                <MergeForm key={opening} label={target.label} choices={target.choices} onClose={onClose} />
              )}
            </>
          )}
        </Dialog.Popup>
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
    <div className="mt-6 flex flex-wrap items-center justify-end gap-2">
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
function LabelForm({
  target,
  labels,
  onClose,
}: {
  target: LabelFormTarget;
  labels: readonly SyncRow<'label'>[];
  onClose: () => void;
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
  const noun = group ? 'group' : 'label';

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
    <form noValidate onSubmit={submit} className="mt-4 flex flex-col gap-4">
      <Field label="Name" error={nameError}>
        <TextInput
          autoComplete="off"
          autoFocus
          value={name}
          onChange={(event) => {
            setName(event.target.value);
            setNameError(undefined);
            setError(undefined);
          }}
        />
      </Field>
      <Field label="Description" hint="Optional">
        <TextInput
          autoComplete="off"
          maxLength={LABEL_DESCRIPTION_MAX_LENGTH}
          value={description}
          onChange={(event) => setDescription(event.target.value)}
        />
      </Field>
      <div className="flex flex-wrap gap-2">
        <Picker
          label="Color"
          items={labelColorSchema.options.map((value) => ({
            value,
            label: colorName(value),
            leading: <LabelDot color={value} />,
          }))}
          value={color}
          onValueChange={(value) => value && setColor(labelColorSchema.parse(value))}
          trigger={
            <Button variant="secondary" aria-label={`Color: ${colorName(color)}`}>
              <LabelDot color={color} />
              {colorName(color)}
              <IconChevronDown size={16} aria-hidden />
            </Button>
          }
        />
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
              <Button variant="secondary">
                Group: {groups.find((entry) => entry.id === parentId)?.name ?? 'none'}
                <IconChevronDown size={16} aria-hidden />
              </Button>
            }
          />
        )}
      </div>
      <Fold outer="-mt-4" className="pt-4">
        {error && (
          <p role="alert" className="text-small text-danger-text">
            {error}
          </p>
        )}
      </Fold>
      <Actions
        verb={existing ? 'Save' : `Create ${noun}`}
        pending={pending}
        note={online ? undefined : needsConnection}
        onCancel={onClose}
      />
    </form>
  );
}

/** "Merge into…" (#697, owners): every issue of this label gets the chosen one, and this label is deleted. */
function MergeForm({
  label,
  choices,
  onClose,
}: {
  label: SyncRow<'label'>;
  choices: readonly LabelChoice[];
  onClose: () => void;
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
    <>
      <Dialog.Description className="mt-2 text-reading text-text-secondary">
        Every issue with “{label.name}” gets the label you choose, and “{label.name}” is deleted. This can’t be undone.
      </Dialog.Description>
      <form noValidate onSubmit={submit} className="mt-4 flex flex-col gap-4">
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
            <Button variant="secondary" className="self-start">
              Into: {target?.name ?? 'choose a label'}
              <IconChevronDown size={16} aria-hidden />
            </Button>
          }
        />
        <Fold outer="-mt-4" className="pt-4">
          {error && (
            <p role="alert" className="text-small text-danger-text">
              {error}
            </p>
          )}
        </Fold>
        <Actions verb="Merge" pending={pending} note={online ? undefined : needsConnection} onCancel={onClose} />
      </form>
    </>
  );
}

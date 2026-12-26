'use client';

import { Dialog } from '@base-ui/react/dialog';
import {
  IconArrowDown,
  IconArrowUp,
  IconChevronDown,
  IconDots,
  IconPencil,
  IconPlus,
  IconTrash,
} from '@tabler/icons-react';
import {
  type IssueStatus,
  issueStatusSchema,
  type LabelColor,
  labelColorSchema,
  type SyncRow,
  TEAM_STATUS_NAME_MAX,
  TEAM_STATUSES_MAX,
  teamStatusNameSchema,
  type WorkflowStatus,
  workflowStatusSchema,
} from '@thrustq/shared';
import { type FormEvent, type RefObject, useId, useRef, useState } from 'react';
import { cx } from '../lib/cx';
import { uuid7 } from '../lib/local-db/uuid7';
import { sendStatusChange } from '../lib/status/settings';
import { useTeamStatuses } from '../lib/status/use-statuses';
import { useQuery, useRow } from '../lib/store';
import { useConnectionGuard, useSyncEngine } from '../lib/sync/provider';
import { useNeedsConnectionText } from '../lib/sync/use-needs-connection-text';
import { toast } from '../lib/toast';
import { useReturnFocus } from '../lib/use-return-focus';
import { Button } from './button';
import { ConfirmDialog } from './confirm-dialog';
import { Field } from './field';
import { IconButton } from './icon-button';
import { LabelDot } from './label-chip';
import { DropdownMenu, type MenuItems } from './menu';
import { levelThree, modalMotion, scrimClass } from './overlay';
import { Picker } from './picker';
import { settingsSection } from './settings-layout';
import { StatusIcon, statusNames } from './status-icon';
import { TextInput } from './text-input';

type Status = SyncRow<'team_status'>;

/** The choice that leaves a status the color of its category. */
const CATEGORY_COLOR = 'default';

const colorName = (color: string) => `${color[0]?.toUpperCase()}${color.slice(1)}`;

type Editing =
  | { kind: 'new'; category: WorkflowStatus }
  | { kind: 'edit'; status: Status; returnFocus: RefObject<HTMLElement | null> };

/** The category a status can be added to, or `null`: a team has one Triage and one Duplicate status, no more (#708). */
function addable(category: IssueStatus): WorkflowStatus | null {
  const parsed = workflowStatusSchema.safeParse(category);
  return parsed.success ? parsed.data : null;
}

/**
 * The Statuses section of team settings (#714, docs/product/statuses.md): the team's statuses by category, with their
 * names, colors and order. Owners only, as the page around it. Every change is an online mutation: offline the controls
 * are inert with "Needs a connection".
 */
export function TeamStatusSettings({ teamId }: { teamId: string }) {
  const needsConnection = useNeedsConnectionText();
  const engine = useSyncEngine();
  const { online } = useConnectionGuard();
  const statuses = useTeamStatuses(teamId);
  const triage = useRow('team', teamId)?.triage_enabled ?? false;
  const [editing, setEditing] = useState<Editing | null>(null);
  const [deleting, setDeleting] = useState<Status | null>(null);
  const sending = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const headingId = useId();
  const noteId = useId();

  // No statuses on this device: an older copy that has not pulled them yet.
  if (statuses.length === 0) return null;
  const full = statuses.filter((status) => addable(status.category) !== null).length >= TEAM_STATUSES_MAX;
  // Triage is listed only while the queue is on: nothing gets there otherwise.
  const categories = issueStatusSchema.options.filter((category) => category !== 'triage' || triage);
  const note = online ? undefined : needsConnection;

  const move = async (status: Status, by: -1 | 1) => {
    if (!engine || !online || sending.current) return;
    const ids = statuses.filter((other) => other.category === status.category).map((other) => other.id);
    const from = ids.indexOf(status.id);
    const to = from + by;
    if (from < 0 || to < 0 || to >= ids.length) return;
    ids.splice(to, 0, ...ids.splice(from, 1));
    sending.current = true;
    const problem = await sendStatusChange(engine, 'team_status.reorder', {
      team_id: teamId,
      category: status.category,
      ids,
    });
    sending.current = false;
    toast(problem ?? `${status.name} moved ${by < 0 ? 'up' : 'down'}`);
  };

  return (
    <section aria-labelledby={headingId} className={settingsSection}>
      <div className="-mb-4 flex items-center">
        <h2 ref={heading} tabIndex={-1} id={headingId} className="text-section text-text-primary">
          Statuses
        </h2>
      </div>
      <p className="text-body text-text-secondary">
        The steps of this team's work. Each status is in a category; filters, automations and the API go by the
        category.
      </p>
      {!online && (
        <p id={noteId} className="text-small text-text-tertiary">
          {needsConnection}
        </p>
      )}
      {/* One table: the category in its own column, its statuses beside it. */}
      <div className="flex flex-col">
        {categories.map((category) => {
          const rows = statuses.filter((status) => status.category === category);
          const addInert = !online || full;
          const open = addable(category);
          return (
            <div
              key={category}
              className="flex flex-wrap items-start gap-x-8 border-border-default border-b py-4 last:border-b-0"
            >
              <h3 className="flex h-32 w-120 shrink-0 items-center text-small-medium text-text-tertiary max-md:w-auto max-md:flex-1">
                {statusNames[category]}
              </h3>
              <ul
                aria-label={`${statusNames[category]} statuses`}
                className="flex min-w-0 flex-1 flex-col max-md:order-1 max-md:basis-full"
              >
                {rows.map((status, index) => (
                  <StatusRow
                    key={status.id}
                    status={status}
                    category={category}
                    online={online}
                    note={note}
                    first={index === 0}
                    last={index === rows.length - 1}
                    only={rows.length === 1}
                    onMove={(by) => void move(status, by)}
                    onEdit={(returnFocus) => setEditing({ kind: 'edit', status, returnFocus })}
                    onDelete={() => setDeleting(status)}
                  />
                ))}
              </ul>
              <span className="flex h-32 w-24 shrink-0 items-center">
                {open && (
                  <IconButton
                    icon={IconPlus}
                    size="small"
                    label={`Add a status to ${statusNames[category]}`}
                    tooltip={note ?? (full ? `A team has at most ${TEAM_STATUSES_MAX} statuses` : undefined)}
                    aria-disabled={addInert || undefined}
                    aria-describedby={online ? undefined : noteId}
                    onClick={() => !addInert && setEditing({ kind: 'new', category: open })}
                  />
                )}
              </span>
            </div>
          );
        })}
      </div>
      {editing && <StatusFormDialog teamId={teamId} target={editing} onClose={() => setEditing(null)} />}
      {deleting && (
        <DeleteStatusDialog
          status={deleting}
          others={statuses.filter((other) => other.category === deleting.category && other.id !== deleting.id)}
          onClose={() => setDeleting(null)}
          returnFocus={heading}
        />
      )}
    </section>
  );
}

/** One status with what can be done to it behind its "…". */
function StatusRow({
  status,
  category,
  online,
  note,
  first,
  last,
  only,
  onMove,
  onEdit,
  onDelete,
}: {
  status: Status;
  category: IssueStatus;
  online: boolean;
  /** Why nothing can be changed, offline. */
  note: string | undefined;
  first: boolean;
  last: boolean;
  /** The only status of its category, which stays. */
  only: boolean;
  onMove: (by: -1 | 1) => void;
  onEdit: (returnFocus: RefObject<HTMLElement | null>) => void;
  onDelete: () => void;
}) {
  const more = useRef<HTMLButtonElement>(null);
  const items: MenuItems = [
    {
      id: 'up',
      label: 'Move up',
      icon: IconArrowUp,
      disabled: !online || first,
      disabledReason: note,
      onSelect: () => onMove(-1),
    },
    {
      id: 'down',
      label: 'Move down',
      icon: IconArrowDown,
      disabled: !online || last,
      disabledReason: note,
      onSelect: () => onMove(1),
    },
    {
      id: 'edit',
      label: 'Edit…',
      icon: IconPencil,
      disabled: !online,
      disabledReason: note,
      onSelect: () => onEdit(more),
    },
    {
      id: 'delete',
      label: 'Delete…',
      icon: IconTrash,
      tone: 'danger',
      disabled: !online || only,
      disabledReason: note ?? (only ? 'A category keeps at least one status' : undefined),
      onSelect: onDelete,
    },
  ];
  return (
    <li className="flex h-32 items-center gap-8 max-md:h-44">
      <StatusIcon status={category} name={status.name} color={status.color} aria-hidden />
      <span className="min-w-0 flex-1 truncate text-body text-text-primary">{status.name}</span>
      <DropdownMenu
        label={`${status.name} actions`}
        align="end"
        items={items}
        trigger={
          <IconButton
            ref={more}
            icon={IconDots}
            label={`More for ${status.name}`}
            size="small"
            className="touch-target"
          />
        }
      />
    </li>
  );
}

/** A new status of one category, or the name and color of one there is. It stays open with the reason when refused. */
function StatusFormDialog({ teamId, target, onClose }: { teamId: string; target: Editing; onClose: () => void }) {
  const fromOpener = useReturnFocus(true);
  // Edit comes from a menu item, gone by now: focus goes back to the row's "…".
  const returnFocus = target.kind === 'edit' ? () => target.returnFocus.current ?? true : fromOpener;
  const engine = useSyncEngine();
  const { online } = useConnectionGuard();
  const needsConnection = useNeedsConnectionText();
  const existing = target.kind === 'edit' ? target.status : undefined;
  const category = target.kind === 'edit' ? target.status.category : target.category;
  const [name, setName] = useState(existing?.name ?? '');
  const [color, setColor] = useState<LabelColor | null>(existing?.color ?? null);
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);
  const sending = useRef(false);

  const send = () => {
    if (!engine) return null;
    const trimmed = name.trim();
    if (target.kind === 'new') {
      return sendStatusChange(engine, 'team_status.create', {
        id: uuid7(),
        team_id: teamId,
        category: target.category,
        name: trimmed,
        color,
      });
    }
    // Only what was changed is sent, so it doesn't undo somebody else's change of the other field.
    const change = {
      ...(trimmed === target.status.name ? {} : { name: trimmed }),
      ...(color === target.status.color ? {} : { color }),
    };
    if (Object.keys(change).length === 0) return Promise.resolve(null);
    return sendStatusChange(engine, 'team_status.update', { id: target.status.id, ...change });
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (sending.current || !online) return;
    if (!teamStatusNameSchema.safeParse(name).success) {
      setError(name.trim() === '' ? 'Enter a name.' : `Use ${TEAM_STATUS_NAME_MAX} characters or fewer.`);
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

  const shownColor = color ? colorName(color) : 'Default';

  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()} disablePointerDismissal>
      <Dialog.Portal>
        <Dialog.Backdrop className={scrimClass} />
        <Dialog.Popup
          aria-modal="true"
          finalFocus={returnFocus}
          className={cx(
            levelThree,
            modalMotion,
            'fixed top-1/2 left-1/2 z-50 w-400 max-w-[calc(100vw-var(--space-16))] -translate-1/2 rounded-12 p-16',
            'max-h-[calc(100dvh-var(--space-16))] overflow-y-auto wrap-anywhere',
          )}
        >
          <Dialog.Title className="text-section text-text-primary">
            {existing ? 'Edit status' : `New ${statusNames[category]} status`}
          </Dialog.Title>
          <form noValidate onSubmit={submit} className="mt-16 flex flex-col gap-16">
            <Field label="Name" error={error}>
              <TextInput
                autoComplete="off"
                autoFocus
                value={name}
                onChange={(event) => {
                  setName(event.target.value);
                  setError(undefined);
                }}
              />
            </Field>
            <div className="flex">
              <Picker
                label="Color"
                items={[
                  { value: CATEGORY_COLOR, label: 'Default' },
                  ...labelColorSchema.options.map((value) => ({
                    value,
                    label: colorName(value),
                    leading: <LabelDot color={value} />,
                  })),
                ]}
                value={color ?? CATEGORY_COLOR}
                onValueChange={(value) => {
                  if (value === null) return;
                  setColor(value === CATEGORY_COLOR ? null : labelColorSchema.parse(value));
                }}
                trigger={
                  <Button variant="secondary" aria-label={`Color: ${shownColor}`}>
                    <StatusIcon status={category} color={color} aria-hidden />
                    {shownColor}
                    <IconChevronDown size={16} aria-hidden />
                  </Button>
                }
              />
            </div>
            <div className="mt-8 flex flex-wrap items-center justify-end gap-8">
              {!online && <p className="mr-auto text-small text-text-tertiary">{needsConnection}</p>}
              <Button variant="secondary" onClick={onClose}>
                Cancel
              </Button>
              <Button
                type="submit"
                variant="primary"
                aria-disabled={pending || !online || undefined}
                aria-busy={pending}
              >
                {existing ? 'Save' : 'Add status'}
              </Button>
            </div>
          </form>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** Deleting asks where the status's issues go: another status of the same category. */
function DeleteStatusDialog({
  status,
  others,
  onClose,
  returnFocus,
}: {
  status: Status;
  others: readonly Status[];
  onClose: () => void;
  returnFocus: RefObject<HTMLElement | null>;
}) {
  const engine = useSyncEngine();
  const { online } = useConnectionGuard();
  const needsConnection = useNeedsConnectionText();
  const count = useQuery(`issues-of-status:${status.id}`, (query) => {
    let found = 0;
    for (const issue of query.rows('issue')) if (issue.status_id === status.id) found += 1;
    return found;
  });
  const [picked, setPicked] = useState<string | null>(null);
  const target = others.find((other) => other.id === picked) ?? others[0];

  const remove = async () => {
    if (!engine || !target) throw new Error('Sync is not running');
    const problem = await sendStatusChange(engine, 'team_status.delete', { id: status.id, move_to_id: target.id });
    if (problem !== null) {
      toast(problem);
      throw new Error(problem);
    }
    toast(`${status.name} deleted`);
  };

  return (
    <ConfirmDialog
      open
      tone="danger"
      title={`Delete ${status.name}?`}
      confirmLabel={`Delete ${status.name}`}
      unavailable={
        !online ? needsConnection : target ? undefined : 'It is now the only status of its category, so it stays.'
      }
      onConfirm={remove}
      onOpenChange={(open) => !open && onClose()}
      returnFocus={returnFocus}
    >
      <p>
        {count === 0 ? 'No issue has this status.' : `${count} ${count === 1 ? 'issue' : 'issues'} will move.`}
        {others.length === 1 && count > 0 && ` They go to ${target?.name}.`}
      </p>
      {others.length > 1 && target && (
        <div className="mt-12 flex items-center gap-8">
          <span>Move its issues to</span>
          <Picker
            label="Move issues to"
            items={others.map((other) => ({
              value: other.id,
              label: other.name,
              leading: <StatusIcon status={other.category} name={other.name} color={other.color} aria-hidden />,
            }))}
            value={target.id}
            onValueChange={(value) => value && setPicked(value)}
            trigger={
              <Button variant="secondary" aria-label={`Move issues to: ${target.name}`}>
                {target.name}
                <IconChevronDown size={16} aria-hidden />
              </Button>
            }
          />
        </div>
      )}
    </ConfirmDialog>
  );
}

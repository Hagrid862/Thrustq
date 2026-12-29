'use client';

import { Dialog } from '@base-ui/react/dialog';
import { IconArrowDown, IconArrowUp, IconChevronDown, IconPencil, IconPlus, IconTrash } from '@tabler/icons-react';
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
import { useListMotion } from '../lib/list/use-list-motion';
import { uuid7 } from '../lib/local-db/uuid7';
import { sendStatusChange } from '../lib/status/settings';
import { useTeamStatuses } from '../lib/status/use-statuses';
import { useQuery, useRow } from '../lib/store';
import { useConnectionGuard, useSyncEngine } from '../lib/sync/provider';
import { useNeedsConnectionText } from '../lib/sync/use-needs-connection-text';
import { toast } from '../lib/toast';
import { useKeptDialog } from '../lib/use-kept-dialog';
import { Fold } from './appear';
import { Button } from './button';
import { ConfirmDialog } from './confirm-dialog';
import { Field } from './field';
import { IconButton } from './icon-button';
import { LabelDot } from './label-chip';
import { formDialog, scrimClass } from './overlay';
import { Picker } from './picker';
import { SettingsMessage, SettingsSection, settingsRow } from './settings-section';
import { StatusIcon, statusNames } from './status-icon';
import { TextInput } from './text-input';

type Status = SyncRow<'team_status'>;

/** The choice that leaves a status the color of its category. */
const CATEGORY_COLOR = 'default';

const colorName = (color: string) => `${color[0]?.toUpperCase()}${color.slice(1)}`;

type Editing = { kind: 'new'; category: WorkflowStatus } | { kind: 'edit'; status: Status };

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
  const form = useKeptDialog(editing);
  /** The button that opened the form: the focus goes back to it. */
  const opener = useRef<HTMLElement | null>(null);
  const removal = useKeptDialog(deleting);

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
    <SettingsSection
      title="Statuses"
      headingId={headingId}
      headingRef={heading}
      description="The steps of this team's work. Each status is in a category; filters, automations and the API go by the category."
    >
      <SettingsMessage id={noteId}>{!online && needsConnection}</SettingsMessage>
      <div className="flex flex-col">
        {issueStatusSchema.options.map((category) => {
          const rows = statuses.filter((status) => status.category === category);
          const addInert = !online || full;
          const open = addable(category);
          return (
            <Fold key={category} className="pt-2">
              {categories.includes(category) ? (
                <div className="flex flex-col gap-1">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="m-0 text-small-medium text-text-tertiary">{statusNames[category]}</h3>
                    {open && (
                      <IconButton
                        icon={IconPlus}
                        size="small"
                        label={`Add a status to ${statusNames[category]}`}
                        tooltip={note ?? (full ? `A team has at most ${TEAM_STATUSES_MAX} statuses` : undefined)}
                        aria-disabled={addInert || undefined}
                        aria-describedby={online ? undefined : noteId}
                        onClick={(event) => {
                          if (addInert) return;
                          opener.current = event.currentTarget;
                          setEditing({ kind: 'new', category: open });
                        }}
                      />
                    )}
                  </div>
                  <StatusList
                    category={category}
                    statuses={rows}
                    online={online}
                    note={note}
                    onMove={(status, by) => void move(status, by)}
                    onEdit={(status, button) => {
                      opener.current = button;
                      setEditing({ kind: 'edit', status });
                    }}
                    onDelete={setDeleting}
                  />
                </div>
              ) : null}
            </Fold>
          );
        })}
      </div>
      {form.target && (
        <StatusFormDialog
          key={form.opening}
          open={form.open}
          teamId={teamId}
          target={form.target}
          onClose={() => setEditing(null)}
          returnFocus={opener}
        />
      )}
      {removal.target && (
        <DeleteStatusDialog
          key={removal.opening}
          open={removal.open}
          status={removal.target}
          others={statuses.filter(
            (other) => other.category === removal.target?.category && other.id !== removal.target?.id,
          )}
          onClose={() => setDeleting(null)}
          returnFocus={heading}
        />
      )}
    </SettingsSection>
  );
}

/** The statuses of one category, in their order; a row that is moved slides to its place. */
function StatusList({
  category,
  statuses,
  online,
  note,
  onMove,
  onEdit,
  onDelete,
}: {
  category: IssueStatus;
  statuses: readonly Status[];
  online: boolean;
  /** Why nothing can be changed now. */
  note: string | undefined;
  onMove: (status: Status, by: -1 | 1) => void;
  onEdit: (status: Status, button: HTMLElement) => void;
  onDelete: (status: Status) => void;
}) {
  const list = useRef<HTMLUListElement>(null);
  useListMotion(
    list,
    statuses.map((status) => status.id),
  );
  const only = statuses.length === 1;
  return (
    <ul
      ref={list}
      aria-label={`${statusNames[category]} statuses`}
      className="relative -mx-2 flex list-none flex-col p-0"
    >
      {statuses.map((status, index) => (
        <li key={status.id} data-motion-key={status.id} className={settingsRow}>
          <StatusIcon status={category} name={status.name} color={status.color} aria-hidden />
          <span className="min-w-0 flex-1 truncate text-body text-text-primary">{status.name}</span>
          <div className="flex shrink-0 items-center">
            <IconButton
              icon={IconArrowUp}
              size="small"
              label={`Move ${status.name} up`}
              aria-disabled={!online || index === 0 || undefined}
              onClick={() => onMove(status, -1)}
            />
            <IconButton
              icon={IconArrowDown}
              size="small"
              label={`Move ${status.name} down`}
              aria-disabled={!online || index === statuses.length - 1 || undefined}
              onClick={() => onMove(status, 1)}
            />
            <IconButton
              icon={IconPencil}
              size="small"
              label={`Edit ${status.name}`}
              tooltip={note}
              aria-disabled={!online || undefined}
              onClick={(event) => online && onEdit(status, event.currentTarget)}
            />
            <IconButton
              icon={IconTrash}
              size="small"
              label={`Delete ${status.name}`}
              tooltip={note ?? (only ? 'A category keeps at least one status' : undefined)}
              aria-disabled={!online || only || undefined}
              onClick={() => online && !only && onDelete(status)}
            />
          </div>
        </li>
      ))}
    </ul>
  );
}

/** A new status of one category, or the name and color of one there is. It stays open with the reason when refused. */
function StatusFormDialog({
  open,
  teamId,
  target,
  onClose,
  returnFocus,
}: {
  /** `false` while it closes. */
  open: boolean;
  teamId: string;
  target: Editing;
  onClose: () => void;
  returnFocus: RefObject<HTMLElement | null>;
}) {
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
    <Dialog.Root open={open} onOpenChange={(next) => !next && onClose()} disablePointerDismissal>
      <Dialog.Portal>
        <Dialog.Backdrop className={scrimClass} />
        <Dialog.Popup aria-modal="true" finalFocus={returnFocus} className={formDialog}>
          <Dialog.Title className="text-section text-text-primary">
            {existing ? 'Edit status' : `New ${statusNames[category]} status`}
          </Dialog.Title>
          <form noValidate onSubmit={submit} className="mt-4 flex flex-col gap-4">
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
            <div className="flex flex-wrap items-center justify-end gap-2">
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
  open,
  status,
  others,
  onClose,
  returnFocus,
}: {
  /** `false` while it closes. */
  open: boolean;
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
  // The count as it was when confirmed: the pull moves the issues while the dialog is still closing.
  const [confirmed, setConfirmed] = useState<number | null>(null);
  const moving = confirmed ?? count;

  const remove = async () => {
    if (!engine || !target) throw new Error('Sync is not running');
    setConfirmed(count);
    const problem = await sendStatusChange(engine, 'team_status.delete', { id: status.id, move_to_id: target.id });
    if (problem !== null) {
      setConfirmed(null);
      toast(problem);
      throw new Error(problem);
    }
    toast(`${status.name} deleted`);
  };

  return (
    <ConfirmDialog
      open={open}
      tone="danger"
      title={`Delete ${status.name}?`}
      confirmLabel={`Delete ${status.name}`}
      unavailable={
        !online ? needsConnection : target ? undefined : 'It is now the only status of its category, so it stays.'
      }
      onConfirm={remove}
      onOpenChange={(next) => !next && onClose()}
      returnFocus={returnFocus}
    >
      <p>
        {moving === 0 ? 'No issue has this status.' : `${moving} ${moving === 1 ? 'issue' : 'issues'} will move.`}
        {others.length === 1 && moving > 0 && ` They go to ${target?.name}.`}
      </p>
      {others.length > 1 && target && (
        <div className="mt-3 flex items-center gap-2">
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

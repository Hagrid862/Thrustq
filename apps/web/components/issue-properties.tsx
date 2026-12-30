'use client';

import { IconFlag, IconRefresh, IconTriangle, IconUser, IconX } from '@tabler/icons-react';
import { cycleLabel, dateSchema, type SyncRow } from '@thrustq/shared';
import Link from 'next/link';
import { type ComponentPropsWithRef, Fragment, type ReactNode, useEffect, useRef, useState } from 'react';
import { madeRecentChange } from '../lib/announce';
import { cx } from '../lib/cx';
import { cycleRange } from '../lib/cycle/cycles';
import { assigneeChangeText } from '../lib/issue/change-announcement';
import { estimateName } from '../lib/issue/estimate';
import { useIssueEditing } from '../lib/issue/use-archived';
import { useEstimateScale } from '../lib/issue/use-estimate-scale';
import { routes } from '../lib/routes';
import type { ShortcutId } from '../lib/shortcuts/definitions';
import { useAriaKeyShortcuts, useShortcut } from '../lib/shortcuts/hooks';
import { useIssueStatus } from '../lib/status/use-statuses';
import { personLabel, useIssueLabels, useMilestonesOf, useProjectViewers, useRow, useUser } from '../lib/store';
import { useSyncIdentity } from '../lib/sync/provider';
import { toast } from '../lib/toast';
import { Appear } from './appear';
import { AssigneePicker } from './assignee-picker';
import { Avatar } from './avatar';
import { CyclePicker, useCycleChoices } from './cycle-picker';
import { DateInput, fromDay, toDay } from './date-input';
import { EstimatePicker } from './estimate-picker';
import { Icon } from './icon';
import { IconButton } from './icon-button';
import type { IssuePickerProps } from './issue-picker';
import { IssueStatusIcon } from './issue-status-icon';
import { LabelChip } from './label-chip';
import { LabelsPicker } from './labels-picker';
import { MilestonePicker } from './milestone-picker';
import { PriorityIcon, priorityNames } from './priority-icon';
import { PriorityPicker } from './priority-picker';
import { SlaBadge } from './sla-badge';
import { StatusPicker } from './status-picker';

type PickerName = 'status' | 'priority' | 'assignee' | 'labels' | 'estimate' | 'cycle' | 'milestone';

type Props = {
  issue: SyncRow<'issue'>;
  workspace: string;
  className?: string;
};

/**
 * The properties of the issue view (components.md, `issue/properties`): a description list of 40 px rows in a filled
 * tile. A row that comes or goes with a setting of the team (estimate, cycle, milestone, SLA) folds. Status,
 * Priority, Assignee and Labels are buttons that open their picker under the row, by mouse and by `S`, `P`, `A`, `L`
 * (and `I`, which assigns to you at once); Created by is plain text; Project shows where the issue is (moving it is in the
 * command menu and the "⋯" menu, #116); Cycle is a button with its picker (#426), there while the team has cycles on or the
 * issue is in one (no key: the command menu has "Add to cycle…"); Due date is the browser's date input (the date picker isn't drawn, components.md).
 *
 * Below 1024 px the list sits under the title in one column (the page's grid); on a phone the rows are 44 px for touch
 * (layout.md). A change to any value is announced politely, by you or by a pull (accessibility.md).
 */
export function IssueProperties({ issue, workspace, className }: Props) {
  const status = useIssueStatus(issue);
  const [open, setOpen] = useState<PickerName | null>(null);
  const { canEdit, mutate } = useIssueEditing(issue.id);
  const myId = useSyncIdentity()?.userId;
  const viewers = useProjectViewers(issue.project_id);

  const toggle = (name: PickerName) => () => setOpen((current) => (current === name ? null : name));
  useShortcut('issue.set-status', toggle('status'), { enabled: canEdit });
  useShortcut('issue.set-priority', toggle('priority'), { enabled: canEdit });
  useShortcut('issue.assign', toggle('assignee'), { enabled: canEdit });
  useShortcut('issue.add-labels', toggle('labels'), { enabled: canEdit });
  const estimates = useEstimateScale(issue.project_id) !== 'none';
  useShortcut('issue.set-estimate', toggle('estimate'), { enabled: canEdit && estimates });
  // `I` assigns to you without a picker. It declines the key when it would do nothing, like the picker's own row.
  const canAssignMe = canEdit && !!myId && issue.assignee_id !== myId && viewers.some((user) => user.id === myId);
  useShortcut(
    'issue.assign-to-me',
    () => {
      if (!canAssignMe || !myId) return false;
      const me = viewers.find((user) => user.id === myId);
      void mutate(
        'issue.set_assignee',
        { issue_id: issue.id, assignee_id: myId },
        assigneeChangeText(me ? personLabel(me) : null),
      );
    },
    { enabled: canAssignMe },
  );

  const picker = (name: PickerName): Pick<IssuePickerProps, 'open' | 'onOpenChange'> => ({
    open: open === name,
    onOpenChange: (next) => setOpen((current) => (next ? name : current === name ? null : current)),
  });

  return (
    <section
      aria-labelledby="issue-properties-heading"
      className={cx('flex flex-col rounded-lg bg-surface-group-header p-2 forced-colors:border', className)}
    >
      <h2
        id="issue-properties-heading"
        className="flex h-8 shrink-0 items-center px-2 text-body-medium font-semibold text-text-primary"
      >
        Properties
      </h2>
      <dl className="flex flex-col">
        <Row name="Status">
          <StatusPicker
            issueId={issue.id}
            {...picker('status')}
            trigger={
              <ValueButton name="Status" text={status.name} shortcut="issue.set-status">
                {/* 14 px in the 16 of the other icons, so the values stand in one line. */}
                <span className="flex w-4 shrink-0 justify-center">
                  <IssueStatusIcon issue={issue} />
                </span>
                {status.name}
              </ValueButton>
            }
          />
        </Row>
        <Row name="Priority">
          <PriorityPicker
            issueId={issue.id}
            {...picker('priority')}
            trigger={
              <ValueButton
                name="Priority"
                text={priorityNames[issue.priority]}
                muted={issue.priority === 'none'}
                shortcut="issue.set-priority"
              >
                <PriorityIcon priority={issue.priority} />
                {priorityNames[issue.priority]}
              </ValueButton>
            }
          />
        </Row>
        <CreatedBy creatorId={issue.creator_id} />
        <Row name="Assignee">
          <AssigneePicker
            issueId={issue.id}
            {...picker('assignee')}
            trigger={<AssigneeButton assigneeId={issue.assignee_id} />}
          />
        </Row>
        <Row name="Labels">
          <LabelsPicker issueId={issue.id} {...picker('labels')} trigger={<LabelsButton issueId={issue.id} />} />
        </Row>
        <EstimateRow issue={issue} {...picker('estimate')} />
        <ProjectRow projectId={issue.project_id} workspace={workspace} />
        <CycleRow issue={issue} {...picker('cycle')} />
        <MilestoneRow issue={issue} {...picker('milestone')} />
        <DueDate issueId={issue.id} value={issue.due_date} />
        <Appear>
          {Boolean(issue.sla_breaches_at) && (
            <Row name="SLA">
              <span className="flex h-menu-item items-center px-2 max-md:h-11">
                <SlaBadge times={issue} />
              </span>
            </Row>
          )}
        </Appear>
      </dl>
      <ChangeAnnouncer issue={issue} />
    </section>
  );
}

// A grid of its own, so that the row itself folds (`motion-fold`): a `dl` takes one `div` around a name and its value.
const rowClass = 'motion-fold grid grid-cols-[5.5rem_minmax(0,1fr)] items-start gap-x-2';
const nameClass = 'flex h-menu-item items-center pl-2 text-small-medium text-text-tertiary max-md:h-11';

/** One row. It takes what `Appear` gives it, for the rows that come and go. */
function Row({ name, children, className, ...rest }: ComponentPropsWithRef<'div'> & { name: string }) {
  return (
    <div className={cx(rowClass, className)} {...rest}>
      <dt className={nameClass}>{name}</dt>
      <dd className="min-w-0">{children}</dd>
    </div>
  );
}

// 8 px corners inside the tile's 16, which has 8 px around the rows.
const valueClass =
  'flex min-h-menu-item w-full min-w-0 items-center gap-2 rounded-md px-2 text-left text-body -outline-offset-2 motion-state hover:bg-surface-pressed aria-expanded:bg-surface-selected disabled:text-text-disabled max-md:min-h-11';

type ValueButtonProps = {
  name: string;
  /** What the value says, for the button's name: "Status: In Progress". */
  text: string;
  muted?: boolean;
  /** The key that opens the picker, when it has one. */
  shortcut?: ShortcutId;
  children: ReactNode;
};

/**
 * The value of an editable row, a button that opens its picker. The picker adds `aria-expanded` and the ref; the name
 * carries the property too, because the visible text is only the value.
 */
function ValueButton({ name, text, muted, shortcut, children, ...rest }: ValueButtonProps) {
  const keyShortcuts = useAriaKeyShortcuts(shortcut);
  return (
    <button
      type="button"
      aria-label={`${name}: ${text}`}
      aria-haspopup="dialog"
      aria-keyshortcuts={keyShortcuts}
      className={cx(valueClass, muted ? 'text-text-tertiary' : 'text-text-primary')}
      {...rest}
    >
      {children}
    </button>
  );
}

function AssigneeButton({ assigneeId, ...rest }: { assigneeId: string | null }) {
  const user = useUser(assigneeId);
  const name = user ? personLabel(user) : null;
  return (
    <ValueButton name="Assignee" text={name ?? 'Unassigned'} muted={!name} shortcut="issue.assign" {...rest}>
      {user && name ? <Avatar name={name} userId={user.id} size={16} /> : <Icon as={IconUser} />}
      <span className="truncate">{name ?? 'Unassigned'}</span>
    </ValueButton>
  );
}

function LabelsButton({ issueId, ...rest }: { issueId: string }) {
  const labels = useIssueLabels(issueId);
  const text = labels.length === 0 ? 'No labels' : labels.map((label) => label.name).join(', ');
  return (
    <ValueButton name="Labels" text={text} muted={labels.length === 0} shortcut="issue.add-labels" {...rest}>
      {labels.length === 0 ? (
        'No labels'
      ) : (
        <span className="flex flex-wrap gap-1 py-2">
          {/* The space keeps the names apart in the text: "Bug UI", not "BugUI", which the button's name has (WCAG 2.5.3). */}
          {labels.map((label) => (
            <Fragment key={label.id}>
              <LabelChip color={label.color} className="bg-surface-panel">
                {label.name}
              </LabelChip>{' '}
            </Fragment>
          ))}
        </span>
      )}
    </ValueButton>
  );
}

/**
 * The cycle of the issue (#426, P2): a picker button, there while the issue's team has cycles on or the issue is in one
 * (a team that turned them off leaves its issues in their cycle, and the person can still take one out). The text is
 * the cycle's name or "Cycle 5" with its dates.
 */
function CycleRow({ issue, ...picker }: { issue: SyncRow<'issue'> } & Pick<IssuePickerProps, 'open' | 'onOpenChange'>) {
  const { enabled, cycles, today } = useCycleChoices(issue.project_id, issue.cycle_id);
  const cycle = issue.cycle_id ? cycles.find((entry) => entry.id === issue.cycle_id) : undefined;
  const text = cycle ? cycleLabel(cycle) : 'No cycle';
  return (
    <Appear>
      {(enabled || Boolean(issue.cycle_id)) && (
        <Row name="Cycle">
          <CyclePicker
            issueId={issue.id}
            {...picker}
            trigger={
              <ValueButton name="Cycle" text={cycle ? `${text}, ${cycleRange(cycle, today)}` : text} muted={!cycle}>
                <Icon as={IconRefresh} className="shrink-0 text-text-secondary" />
                <span className="truncate">{text}</span>
              </ValueButton>
            }
          />
        </Row>
      )}
    </Appear>
  );
}

/** The estimate (#702): a picker button, there while the team uses estimates. An issue without one says so. */
function EstimateRow({
  issue,
  ...picker
}: { issue: SyncRow<'issue'> } & Pick<IssuePickerProps, 'open' | 'onOpenChange'>) {
  const scale = useEstimateScale(issue.project_id);
  const text = issue.estimate === null ? 'No estimate' : estimateName(scale, issue.estimate);
  return (
    <Appear>
      {scale !== 'none' && (
        <Row name="Estimate">
          <EstimatePicker
            issueId={issue.id}
            {...picker}
            trigger={
              <ValueButton name="Estimate" text={text} muted={issue.estimate === null} shortcut="issue.set-estimate">
                <Icon as={IconTriangle} className="shrink-0 text-text-secondary" />
                <span className="truncate">{text}</span>
              </ValueButton>
            }
          />
        </Row>
      )}
    </Appear>
  );
}

/**
 * The issue's milestone (#696): a picker button, there while its project has milestones. An issue in none says so.
 */
function MilestoneRow({
  issue,
  ...picker
}: { issue: SyncRow<'issue'> } & Pick<IssuePickerProps, 'open' | 'onOpenChange'>) {
  const milestones = useMilestonesOf(issue.project_id);
  const milestone = milestones.find((entry) => entry.id === issue.milestone_id);
  const text = milestone?.name ?? 'No milestone';
  return (
    <Appear>
      {milestones.length > 0 && (
        <Row name="Milestone">
          <MilestonePicker
            issueId={issue.id}
            {...picker}
            trigger={
              <ValueButton name="Milestone" text={text} muted={!milestone}>
                <Icon as={IconFlag} className="shrink-0 text-text-secondary" />
                <span className="truncate">{text}</span>
              </ValueButton>
            }
          />
        </Row>
      )}
    </Appear>
  );
}

/** Read-only, directly above Assignee: not a button, not focusable (components.md, accessibility.md). */
function CreatedBy({ creatorId }: { creatorId: string }) {
  const user = useUser(creatorId);
  const name = user ? personLabel(user) : 'Someone';
  return (
    <Row name="Created by">
      <span className="flex h-menu-item min-w-0 items-center gap-2 px-2 text-body text-text-secondary max-md:h-11">
        <Avatar name={name} userId={creatorId} size={16} />
        <span className="truncate">{name}</span>
      </span>
    </Row>
  );
}

/** Where the issue is. Moving it is in the command menu and the "⋯" menu (#116); this row is a link to the project, not a picker. */
function ProjectRow({ projectId, workspace }: { projectId: string; workspace: string }) {
  const project = useRow('project', projectId);
  return (
    <Row name="Project">
      {project ? (
        <Link href={routes.project(workspace, project.prefix)} className={cx(valueClass, 'text-text-primary')}>
          <span className="truncate">{project.name}</span>
        </Link>
      ) : null}
    </Row>
  );
}

// A row of this column: the field's border and ground show once it is focused or refuses what was typed.
const quietField = cx(
  'min-w-0 flex-1 *:data-field-control:rounded-md *:data-field-control:px-[calc(--spacing(2)-1px)]',
  '[&>[data-field-control]:not(:focus-within,:has([data-invalid]))]:border-transparent',
  '[&>[data-field-control]:not(:focus-within,:has([data-invalid]))]:bg-transparent',
  '[&>[data-field-control]:hover:not(:focus-within,:has([data-invalid],:disabled))]:bg-surface-pressed',
);

/**
 * The due date: a `DateInput`, typed or picked from a calendar. A date is sent at once (`issue.set_due_date`, works
 * offline); emptying the field, or "Clear due date" where typing is awkward (a phone), sends `null`.
 */
function DueDate({ issueId, value }: { issueId: string; value: string | null }) {
  const { canEdit, mutate } = useIssueEditing(issueId);
  const [open, setOpen] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  // Where the focus came from: `Esc` gives it back, as closing a picker does, so the issue's keys work again.
  const cameFrom = useRef<EventTarget | null>(null);
  const dueKeys = useAriaKeyShortcuts('issue.set-due-date');
  // `⇧D` goes to the field and opens its calendar (#775).
  useShortcut(
    'issue.set-due-date',
    () => {
      cameFrom.current = document.activeElement;
      input.current?.focus();
      setOpen(true);
    },
    { enabled: canEdit },
  );

  const send = (next: string | null) => {
    if (next !== value) void mutate('issue.set_due_date', { issue_id: issueId, due_date: next });
  };
  const change = (day: Date | null) => {
    // `null` comes for an emptied field, and also for text that is no date: that one clears nothing.
    if (!day) {
      if (!input.current?.value.trim()) send(null);
      // With no date saved the field keeps the text and marks it itself.
      else if (value) toast('Type the due date like "March 31, 2027".');
      return;
    }
    const next = fromDay(day);
    // The column holds a year of four digits.
    if (!(Number(next.slice(0, 4)) >= 1000 && dateSchema.safeParse(next).success))
      toast('Enter a full year for the due date.');
    else send(next);
  };

  return (
    <Row name="Due date">
      <span className="flex min-w-0 flex-1 items-center">
        <DateInput
          ref={input}
          size="sm"
          aria-label="Due date"
          aria-keyshortcuts={dueKeys}
          placeholder="No due date"
          value={toDay(value)}
          disabled={!canEdit}
          open={open}
          onOpenChange={setOpen}
          onValueChange={change}
          onKeyDown={(event) => {
            // With the calendar open, `Esc` is the field's own: it closes the calendar.
            if (event.key !== 'Escape' || event.currentTarget.getAttribute('aria-expanded') === 'true') return;
            event.preventDefault();
            event.stopPropagation();
            event.currentTarget.blur();
            if (cameFrom.current instanceof HTMLElement) cameFrom.current.focus();
          }}
          className={quietField}
        />
        <Appear>
          {value !== null && canEdit && (
            <span className="motion-item">
              <span className="pl-1">
                <IconButton
                  icon={IconX}
                  size="small"
                  label="Clear due date"
                  onClick={() => {
                    send(null);
                    input.current?.focus();
                  }}
                />
              </span>
            </span>
          )}
        </Appear>
      </span>
    </Row>
  );
}

/**
 * Says what changed, in a polite live region that is always mounted (accessibility.md: changes by others are announced).
 * Nothing is said for the first render, only for a value that differs from the one before, so a pull and a rollback read
 * the same way: "Status changed to Done". Your own change is said by `announce` (#389), so it is not said twice here.
 */
function ChangeAnnouncer({ issue }: { issue: SyncRow<'issue'> }) {
  const assignee = useUser(issue.assignee_id);
  const status = useIssueStatus(issue);
  const labels = useIssueLabels(issue.id);
  const cycle = useRow('cycle', issue.cycle_id);
  const milestone = useRow('milestone', issue.milestone_id);
  const scale = useEstimateScale(issue.project_id);
  const values: Record<string, string> = {
    Status: status.name,
    Priority: priorityNames[issue.priority],
    Assignee: assignee ? personLabel(assignee) : 'Unassigned',
    Labels: labels.length === 0 ? 'No labels' : labels.map((label) => label.name).join(', '),
    'Due date': issue.due_date ?? 'No due date',
    Estimate: issue.estimate === null ? 'No estimate' : estimateName(scale, issue.estimate),
    Cycle: cycle ? cycleLabel(cycle) : 'No cycle',
    Milestone: milestone?.name ?? 'No milestone',
  };
  // The estimate is compared as stored: an owner changing the scale rewords it without changing the issue.
  const compared: Record<string, string> = { ...values, Estimate: String(issue.estimate) };
  const key = JSON.stringify(compared);
  const previous = useRef(compared);
  const [message, setMessage] = useState('');

  // biome-ignore lint/correctness/useExhaustiveDependencies: `key` stands for `compared`, which is a new object each render.
  useEffect(() => {
    const changed = Object.keys(compared).filter((name) => compared[name] !== previous.current[name]);
    previous.current = compared;
    // Your own change is said by `announce` ('Status set to Done'): not again, in other words.
    if (changed.length > 0 && !madeRecentChange(issue.id))
      setMessage(changed.map((name) => `${name} changed to ${values[name]}`).join('. '));
  }, [key]);

  return (
    <div role="status" aria-live="polite" className="sr-only">
      {message}
    </div>
  );
}

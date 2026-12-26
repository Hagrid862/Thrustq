'use client';

import { IconCalendar, IconFlag, IconRefresh, IconTriangle, IconUser } from '@tabler/icons-react';
import { cycleLabel, dateSchema, type SyncRow } from '@thrustq/shared';
import Link from 'next/link';
import { Fragment, type ReactNode, useEffect, useRef, useState } from 'react';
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
import { AssigneePicker } from './assignee-picker';
import { Avatar } from './avatar';
import { CyclePicker, useCycleChoices } from './cycle-picker';
import { EstimatePicker } from './estimate-picker';
import { Icon } from './icon';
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
 * The properties of the issue view (components.md, `issue/properties`): a description list of 32 px rows. Status,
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
    <section aria-labelledby="issue-properties-heading" className={className}>
      <h2 id="issue-properties-heading" className="sr-only">
        Properties
      </h2>
      <dl className="flex flex-col gap-2">
        <Row name="Status">
          <StatusPicker
            issueId={issue.id}
            {...picker('status')}
            trigger={
              <ValueButton name="Status" text={status.name} shortcut="issue.set-status">
                <IssueStatusIcon issue={issue} />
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
        {issue.sla_breaches_at && (
          <Row name="SLA">
            <span className="flex h-menu-item items-center px-8 max-md:h-44">
              <SlaBadge times={issue} />
            </span>
          </Row>
        )}
      </dl>
      <ChangeAnnouncer issue={issue} />
    </section>
  );
}

const rowClass = 'flex min-h-menu-item items-center gap-8 max-md:min-h-44';
const nameClass = 'w-88 shrink-0 pl-8 text-small-medium text-text-tertiary';

function Row({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div className={rowClass}>
      <dt className={nameClass}>{name}</dt>
      <dd className="min-w-0 flex-1">{children}</dd>
    </div>
  );
}

const valueClass =
  'flex min-h-menu-item w-full min-w-0 items-center gap-8 rounded-8 py-4 max-md:min-h-44 px-8 text-left text-body -outline-offset-2 transition-colors duration-(--motion-hover-out) ease-(--motion-hover-easing) hover:bg-surface-chip-hover hover:duration-(--motion-hover-in) aria-expanded:bg-surface-selected disabled:text-text-disabled';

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
        <span className="flex flex-wrap gap-4 py-4">
          {/* The space keeps the names apart in the text: "Bug UI", not "BugUI", which the button's name has (WCAG 2.5.3). */}
          {labels.map((label) => (
            <Fragment key={label.id}>
              <LabelChip color={label.color}>{label.name}</LabelChip>{' '}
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
  if (!enabled && !issue.cycle_id) return null;
  const text = cycle ? cycleLabel(cycle) : 'No cycle';
  return (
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
  );
}

/** The estimate (#702): a picker button, there while the team uses estimates. An issue without one says so. */
function EstimateRow({
  issue,
  ...picker
}: { issue: SyncRow<'issue'> } & Pick<IssuePickerProps, 'open' | 'onOpenChange'>) {
  const scale = useEstimateScale(issue.project_id);
  if (scale === 'none') return null;
  const text = issue.estimate === null ? 'No estimate' : estimateName(scale, issue.estimate);
  return (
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
  if (milestones.length === 0) return null;
  const text = milestone?.name ?? 'No milestone';
  return (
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
  );
}

/** Read-only, directly above Assignee: not a button, not focusable (components.md, accessibility.md). */
function CreatedBy({ creatorId }: { creatorId: string }) {
  const user = useUser(creatorId);
  const name = user ? personLabel(user) : 'Someone';
  return (
    <div className={rowClass}>
      <dt className={nameClass}>Created by</dt>
      <dd className="flex min-w-0 flex-1 items-center gap-8 px-8 text-body text-text-secondary">
        <Avatar name={name} userId={creatorId} size={14} />
        <span className="truncate">{name}</span>
      </dd>
    </div>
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

/**
 * The due date, the browser's date input: the picker isn't drawn (components.md, "Issue view gaps"). A date is sent at
 * once (`issue.set_due_date`, works offline); clearing the field sends `null`. A browser fires a change for each digit
 * typed into the year (`0002`, `0020`, `0202`, `2027`), so the field keeps what is typed and sends only a date whose
 * year has four digits (the date schema decides; a fifth digit is not sent either).
 */
function DueDate({ issueId, value }: { issueId: string; value: string | null }) {
  const { canEdit, mutate } = useIssueEditing(issueId);
  const [draft, setDraft] = useState(value ?? '');
  const [editing, setEditing] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  // Where the focus came from: `Esc` gives it back, as closing a picker does, so the issue's keys work again.
  const cameFrom = useRef<EventTarget | null>(null);
  const dueKeys = useAriaKeyShortcuts('issue.set-due-date');
  // `⇧D` goes to the field and opens the browser's calendar (#775).
  useShortcut(
    'issue.set-due-date',
    () => {
      input.current?.focus();
      try {
        input.current?.showPicker();
      } catch {
        // Not every browser opens it from a key: the field has the focus, to type in.
      }
    },
    { enabled: canEdit },
  );

  // Not typing: follow the stored date (a pull, a rollback).
  useEffect(() => {
    if (!editing) setDraft(value ?? '');
  }, [value, editing]);

  const change = (next: string) => {
    setDraft(next);
    if (next !== '' && !(Number(next.slice(0, 4)) >= 1000 && dateSchema.safeParse(next).success)) return;
    if ((next || null) === value) return;
    void mutate('issue.set_due_date', { issue_id: issueId, due_date: next || null });
  };

  return (
    <Row name="Due date">
      <span className="flex items-center gap-8 px-8">
        <Icon as={IconCalendar} className="shrink-0 text-text-secondary" />
        <input
          ref={input}
          type="date"
          aria-label="Due date"
          aria-keyshortcuts={dueKeys}
          value={draft}
          disabled={!canEdit}
          onFocus={(event) => {
            cameFrom.current = event.relatedTarget;
            setEditing(true);
          }}
          onBlur={() => setEditing(false)}
          onKeyDown={(event) => {
            if (event.key !== 'Escape') return;
            event.preventDefault();
            event.stopPropagation();
            event.currentTarget.blur();
            if (cameFrom.current instanceof HTMLElement) cameFrom.current.focus();
          }}
          onChange={(event) => change(event.currentTarget.value)}
          className={cx(
            'h-menu-item min-w-0 flex-1 rounded-8 bg-transparent max-md:h-44 text-body -outline-offset-2 hover:bg-surface-chip-hover disabled:text-text-disabled',
            draft ? 'text-text-primary' : 'text-text-tertiary',
          )}
        />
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

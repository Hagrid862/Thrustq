'use client';

import { IconCalendar, IconFlag, IconRefresh, IconTag, IconTriangle, IconUser } from '@tabler/icons-react';
import { cycleLabel, type SyncRow } from '@thrustq/shared';
import { Fragment, useEffect, useRef, useState } from 'react';
import { madeRecentChange } from '../lib/announce';
import { dueLabel } from '../lib/board/format-due';
import { cycleRange } from '../lib/cycle/cycles';
import { assigneeChangeText } from '../lib/issue/change-announcement';
import { estimateName } from '../lib/issue/estimate';
import { useIssueEditing } from '../lib/issue/use-archived';
import { useEstimateScale } from '../lib/issue/use-estimate-scale';
import { useShortcut } from '../lib/shortcuts/hooks';
import { useIssueStatus } from '../lib/status/use-statuses';
import { personLabel, useIssueLabels, useMilestonesOf, useProjectViewers, useRow, useUser } from '../lib/store';
import { useSyncIdentity } from '../lib/sync/provider';
import { AssigneePicker } from './assignee-picker';
import { Avatar } from './avatar';
import { CyclePicker, useCycleChoices } from './cycle-picker';
import { DueDatePicker } from './due-date-picker';
import { EstimatePicker } from './estimate-picker';
import { Icon } from './icon';
import type { IssuePickerProps } from './issue-picker';
import { IssueStatusIcon } from './issue-status-icon';
import { LabelChip } from './label-chip';
import { LabelsPicker } from './labels-picker';
import { MilestonePicker } from './milestone-picker';
import { PriorityIcon, priorityNames } from './priority-icon';
import { PriorityPicker } from './priority-picker';
import { ProjectGlyph } from './project-icon';
import { ProjectPicker } from './project-picker';
import { PropertyList, PropertyRow, ValueButton, ValueText } from './property-list';
import { SlaBadge } from './sla-badge';
import { StatusPicker } from './status-picker';

type PickerName =
  | 'status'
  | 'priority'
  | 'assignee'
  | 'labels'
  | 'estimate'
  | 'project'
  | 'cycle'
  | 'milestone'
  | 'due';

type Props = {
  issue: SyncRow<'issue'>;
  className?: string;
};

/**
 * The properties of the issue view (components.md, `issue/properties` on `property-list`). Status, Priority, Assignee,
 * Labels, Estimate, Project, Cycle, Milestone and Due date are buttons that open their picker under the row, by mouse
 * and by `S`, `P`, `A`, `L`, `⇧D` (and `I`, which assigns to you at once); Created by is plain text.
 *
 * Below 1024 px the list sits under the title in one column (the page's grid); on a phone it is closed behind a
 * "Properties" row with the status, priority and assignee. A change to any value is announced politely, by you or by a pull (accessibility.md).
 */
export function IssueProperties({ issue, className }: Props) {
  const status = useIssueStatus(issue);
  const [open, setOpen] = useState<PickerName | null>(null);
  // A phone's closed list opens for a picker's key too, and stays open: the picker hangs on its row.
  const [listOpen, setListOpen] = useState(false);
  if (open !== null && !listOpen) setListOpen(true);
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
  // `⇧D` opens the date picker (#775).
  useShortcut('issue.set-due-date', toggle('due'), { enabled: canEdit });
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
      <PropertyList open={listOpen} onOpenChange={setListOpen} summary={<Summary issue={issue} />}>
        <PropertyRow name="Status">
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
        </PropertyRow>
        <PropertyRow name="Priority">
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
        </PropertyRow>
        <CreatedBy creatorId={issue.creator_id} />
        <PropertyRow name="Assignee">
          <AssigneePicker
            issueId={issue.id}
            {...picker('assignee')}
            trigger={<AssigneeButton assigneeId={issue.assignee_id} />}
          />
        </PropertyRow>
        <PropertyRow name="Labels">
          <LabelsPicker issueId={issue.id} {...picker('labels')} trigger={<LabelsButton issueId={issue.id} />} />
        </PropertyRow>
        <EstimateRow issue={issue} {...picker('estimate')} />
        <ProjectRow issue={issue} {...picker('project')} />
        <CycleRow issue={issue} {...picker('cycle')} />
        <MilestoneRow issue={issue} {...picker('milestone')} />
        <DueDate issueId={issue.id} value={issue.due_date} {...picker('due')} />
        {issue.sla_breaches_at && (
          <PropertyRow name="SLA">
            <ValueText>
              <SlaBadge times={issue} />
            </ValueText>
          </PropertyRow>
        )}
      </PropertyList>
      <ChangeAnnouncer issue={issue} />
    </section>
  );
}

/** The status, priority and assignee on a phone's closed "Properties" row. */
function Summary({ issue }: { issue: SyncRow<'issue'> }) {
  const status = useIssueStatus(issue);
  const user = useUser(issue.assignee_id);
  const name = user ? personLabel(user) : null;
  return (
    <>
      <span className="flex shrink-0 items-center gap-6">
        <IssueStatusIcon issue={issue} />
        {status.name}
      </span>
      {issue.priority !== 'none' && (
        <span className="flex shrink-0 items-center">
          <PriorityIcon priority={issue.priority} />
          <span className="sr-only">{priorityNames[issue.priority]} priority</span>
        </span>
      )}
      {user && name && (
        <span className="flex min-w-0 items-center gap-6">
          <Avatar aria-hidden name={name} userId={user.id} size={16} />
          <span className="truncate">{name}</span>
        </span>
      )}
    </>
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
        <>
          <Icon as={IconTag} className="shrink-0 text-text-secondary" />
          No labels
        </>
      ) : (
        // No padding of its own: one line of chips keeps the row as high as the others.
        <span className="flex flex-wrap gap-4">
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
    <PropertyRow name="Cycle">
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
    </PropertyRow>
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
    <PropertyRow name="Estimate">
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
    </PropertyRow>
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
    <PropertyRow name="Milestone">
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
    </PropertyRow>
  );
}

/** Read-only, directly above Assignee: not a button, not focusable (components.md, accessibility.md). */
function CreatedBy({ creatorId }: { creatorId: string }) {
  const user = useUser(creatorId);
  const name = user ? personLabel(user) : 'Someone';
  return (
    <PropertyRow name="Created by">
      <ValueText className="text-text-secondary">
        <Avatar name={name} userId={creatorId} size={14} />
        <span className="truncate">{name}</span>
      </ValueText>
    </PropertyRow>
  );
}

/**
 * Where the issue is, and the picker that moves it (#116): picking a project opens the confirmation. In an archived
 * project the issue can't be moved, so the row is only the name.
 */
function ProjectRow({
  issue,
  ...picker
}: { issue: SyncRow<'issue'> } & Pick<IssuePickerProps, 'open' | 'onOpenChange'>) {
  const project = useRow('project', issue.project_id);
  if (!project) return <PropertyRow name="Project">{null}</PropertyRow>;
  const content = (
    <>
      <ProjectGlyph project={project} />
      <span className="truncate">{project.name}</span>
    </>
  );
  return (
    <PropertyRow name="Project">
      {project.archived_at ? (
        <ValueText>{content}</ValueText>
      ) : (
        <ProjectPicker
          issueId={issue.id}
          {...picker}
          trigger={
            <ValueButton name="Project" text={project.name}>
              {content}
            </ValueButton>
          }
        />
      )}
    </PropertyRow>
  );
}

/** The due date: a button with the app's date picker, sent at once (`issue.set_due_date`, works offline). */
function DueDate({
  issueId,
  value,
  ...picker
}: { issueId: string; value: string | null } & Pick<IssuePickerProps, 'open' | 'onOpenChange'>) {
  const text = value ? dueLabel(value) : 'No due date';
  return (
    <PropertyRow name="Due date">
      <DueDatePicker
        issueId={issueId}
        {...picker}
        trigger={
          <ValueButton name="Due date" text={text} muted={!value} shortcut="issue.set-due-date">
            <Icon as={IconCalendar} className="shrink-0 text-text-secondary" />
            <span className="truncate">{text}</span>
          </ValueButton>
        }
      />
    </PropertyRow>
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
    'Due date': issue.due_date ? dueLabel(issue.due_date) : 'No due date',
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

'use client';

import {
  IconAlarm,
  IconAlarmOff,
  IconArchive,
  IconArchiveOff,
  IconArrowsExchange,
  IconBell,
  IconBellOff,
  IconCalendar,
  IconCircleDashed,
  IconCopy,
  IconCopyPlus,
  IconFlag,
  IconGitBranch,
  IconInbox,
  IconLink,
  IconMarkdown,
  IconRefresh,
  IconSparkles,
  IconTag,
  IconTrash,
  IconTriangle,
  IconUser,
  IconUserPlus,
} from '@tabler/icons-react';
import {
  type EstimateScale,
  hasIssueNumber,
  issuePrioritySchema,
  type MutationArgs,
  type MutationName,
  type SyncRow,
} from '@thrustq/shared';
import { useCallback, useMemo, useState } from 'react';
import { dueLabel } from '../lib/board/format-due';
import type {
  Command,
  CommandGroupId,
  CommandRunContext,
  CommandSource,
  CommandStep,
} from '../lib/command-menu/commands';
import { cycleChangeText, cycleOptionLabel, cycleRange, cycleStage } from '../lib/cycle/cycles';
import { timeLabel } from '../lib/inbox/times';
import {
  assigneeChangeText,
  labelsChangeText,
  priorityChangeText,
  statusChangeText,
} from '../lib/issue/change-announcement';
import { dueDateChangeText } from '../lib/issue/due-date';
import { estimateChangeText } from '../lib/issue/estimate';
import { issueKey } from '../lib/issue/issue-key';
import { withLabel } from '../lib/issue/label-groups';
import { useIssueArchived } from '../lib/issue/use-archived';
import { useEstimateScale } from '../lib/issue/use-estimate-scale';
import { type IssueCopy, useIssueCopy } from '../lib/issue/use-issue-copy';
import { type IssueLifecycle, useIssueLifecycle } from '../lib/issue/use-issue-lifecycle';
import { useIssueMutation } from '../lib/issue/use-issue-mutation';
import { useReminder } from '../lib/notification/use-reminder';
import { subscriptionText, useIsSubscribed } from '../lib/notification/use-subscription';
import { useShortcut } from '../lib/shortcuts/hooks';
import { statusArgs } from '../lib/status/team-statuses';
import { useIssueStatus, useIssueTeamStatuses } from '../lib/status/use-statuses';
import {
  type MoveTargets,
  personLabel,
  useIssue,
  useIssueLabels,
  useLabels,
  useMilestonesOf,
  useProjectViewers,
  useRow,
} from '../lib/store';
import { useSyncIdentity } from '../lib/sync/provider';
import { useNeedsConnectionText } from '../lib/sync/use-needs-connection-text';
import { assigneeOfValue, assigneeSections, NONE } from './assignee-picker';
import { useRegisterCommands } from './command-menu-provider';
import { useCycleChoices } from './cycle-picker';
import { DeleteIssueDialog } from './delete-issue-dialog';
import { dueDateStep, useToday } from './due-date-picker';
import { estimateStep } from './estimate-picker';
import { Icon } from './icon';
import { parentCommands, useParentSteps } from './issue-parent-commands';
import { relationCommands, useRelationSteps } from './issue-relation-commands';
import { labelItems } from './labels-picker';
import { LazyTimeChoiceDialog } from './lazy-time-choice-dialog';
import { milestoneChangeText, milestoneStep } from './milestone-picker';
import { useMoveIssue } from './move-issue-dialog';
import type { PickerItem, PickerSection } from './picker';
import { priorityItems } from './priority-picker';
import { ProjectGlyph } from './project-icon';
import { projectSections } from './project-picker';
import { statusPicker } from './status-picker';

/** `announcement` is what a screen reader hears once the change is accepted (#389). */
type Send = <N extends MutationName>(name: N, args: MutationArgs<N>, announcement?: string) => unknown;

type Options = {
  issue: SyncRow<'issue'>;
  /** The ID people read, `WEB-42`: shown before each title to say which issue the commands act on, and never matched by the query. */
  displayId: string;
  /** The person's own ID, for "Assign to me". */
  myId: string | undefined;
  /** Who can see the issue's project: the people it can be assigned to (the permission rule on the local copy). */
  viewers: readonly SyncRow<'user'>[];
  /** Every label of the workspace, and the ones on this issue. */
  labels: readonly SyncRow<'label'>[];
  applied: readonly SyncRow<'label'>[];
  send: Send;
  /**
   * Whether the person is subscribed to the issue (#442), or `null` while that is not known: then the command isn't listed.
   */
  subscribed?: boolean | null;
  /**
   * The person's own reminder on the issue (#704): when it is set for, and what asks for a time. Without it the reminder
   * commands aren't listed.
   */
  reminder?: { set: boolean; request: () => void };
  /**
   * The cycles the issue can be put in and "today" in UTC (#426, `useCycleChoices`). Without cycles there is nothing
   * to add the issue to; "Remove from cycle" is listed whenever the issue is in one.
   */
  cycleChoices?: { cycles: readonly SyncRow<'cycle'>[]; today: string };
  /** The milestones of the issue's project (#775). Without any there is no "Set milestone…". */
  milestones?: readonly SyncRow<'milestone'>[];
  /** The person's day (`useToday`), for the dates "Set due date…" offers. Without it the command isn't listed. */
  today?: string;
  /** The team's estimate scale. While it is `none` there is no "Set estimate…". */
  scale?: EstimateScale;
  /** The statuses of the issue's team and the one it shows (#714); without them the six categories are offered. */
  teamStatuses?: readonly SyncRow<'team_status'>[];
  statusRow?: SyncRow<'team_status'>;
  /**
   * Move to project (F14, #116): the projects the issue can go to, by team, whether the server is reachable (the new
   * number comes from it, so the command is disabled offline) and what picking a project does (open the confirmation).
   * Without targets, or without `move`, the command isn't listed: there is nowhere to move to.
   */
  move?: {
    targets: readonly MoveTargets[];
    online: boolean;
    /** What the disabled command says while it isn't online. */
    why: string;
    /** Called once the menu is gone, so the confirmation dialog doesn't start while the menu still holds focus. */
    request: (projectId: string) => void;
  };
};

const flatten = (items: readonly PickerItem[] | readonly PickerSection[]): PickerItem[] =>
  items.flatMap((entry) => ('items' in entry ? [...entry.items] : [entry]));

const SUBSCRIBE_COMMAND_ID = 'issue-actions:subscribe';
const REMINDER_COMMAND_IDS = { set: 'issue-actions:remind', remove: 'issue-actions:remove-reminder' } as const;

/** What is about the person and changes nothing in the issue's project, so an archived one keeps it. */
const PERSONAL_COMMAND_IDS = new Set<string>([SUBSCRIBE_COMMAND_ID, ...Object.values(REMINDER_COMMAND_IDS)]);

/**
 * The commands of one issue (F12, #194): set status, set priority, assign to…, add labels and set due date as nested steps, and
 * "Assign to me". The steps are built from the pickers' own rows (`statusPicker`, `priorityItems`, `assigneeSections`,
 * `labelItems`), so the menu and the pickers say the same words in the same order. What doesn't apply isn't listed:
 * "Assign to me" when it is already you or you can't see the project, labels when the workspace has none, and a row
 * that would do nothing (the picker's disabled row). Picking runs the same mutation as the picker, offline too, and closes.
 */
export function issueCommands({
  issue,
  displayId,
  myId,
  viewers,
  labels,
  applied,
  send,
  subscribed = null,
  reminder,
  cycleChoices,
  milestones = [],
  today,
  scale = 'none',
  move,
  teamStatuses = [],
  statusRow,
}: Options): Command[] {
  const statuses = statusPicker(teamStatuses);
  const stepOf = (
    id: string,
    group: CommandGroupId,
    items: readonly PickerItem[],
    current: (item: PickerItem) => boolean,
    pick: (item: PickerItem) => void,
  ): Command[] =>
    items.map((item) => ({
      id: `issue-actions:${id}:${item.value}`,
      title: item.label,
      group,
      leading: (
        <span aria-hidden className="flex">
          {item.leading}
        </span>
      ),
      keywords: item.keywords,
      shortcut: item.shortcut,
      description: current(item) ? 'Current' : undefined,
      checked: current(item),
      run: (menu: CommandRunContext) => {
        menu.close();
        if (!current(item)) pick(item);
      },
    }));

  const step = (title: string, placeholder: string, commands: Command[]): CommandStep => ({
    title,
    placeholder,
    commands,
  });

  const result: Command[] = [
    {
      id: 'issue-actions:set-status',
      title: 'Set status…',
      group: 'issue',
      icon: IconCircleDashed,
      reference: displayId,
      shortcut: 'issue.set-status',
      keywords: ['state', 'progress'],
      opensStep: true,
      run: () =>
        step(
          'Set status',
          'Change status…',
          stepOf(
            'status',
            'status',
            statuses.items,
            (item) => item.value === (statusRow?.id ?? issue.status),
            (item) => {
              const choice = statuses.choiceOf(item.value);
              if (choice)
                send(
                  'issue.set_status',
                  { issue_id: issue.id, ...statusArgs(choice) },
                  statusChangeText(choice.category, choice.name),
                );
            },
          ),
        ),
    },
    {
      id: 'issue-actions:set-priority',
      title: 'Set priority…',
      group: 'issue',
      icon: IconFlag,
      reference: displayId,
      shortcut: 'issue.set-priority',
      keywords: ['urgent', 'high', 'medium', 'low'],
      opensStep: true,
      run: () =>
        step(
          'Set priority',
          'Change priority…',
          stepOf(
            'priority',
            'priority',
            priorityItems,
            (item) => item.value === issue.priority,
            (item) => {
              const priority = issuePrioritySchema.safeParse(item.value);
              if (priority.success)
                send(
                  'issue.set_priority',
                  { issue_id: issue.id, priority: priority.data },
                  priorityChangeText(priority.data),
                );
            },
          ),
        ),
    },
  ];

  const assigneeId = issue.assignee_id;
  const assign = (value: string) => {
    const next = assigneeOfValue(value, myId);
    if (next === undefined || next === assigneeId) return;
    const person = next === null ? null : viewers.find((user) => user.id === next);
    send(
      'issue.set_assignee',
      { issue_id: issue.id, assignee_id: next },
      assigneeChangeText(person ? personLabel(person) : null),
    );
  };
  const assignees = flatten(assigneeSections(viewers, myId, assigneeId)).filter((item) => !item.disabled);
  result.push({
    id: 'issue-actions:assign',
    title: 'Assign to…',
    group: 'issue',
    icon: IconUser,
    reference: displayId,
    shortcut: 'issue.assign',
    keywords: ['assignee', 'owner', 'unassign'],
    opensStep: true,
    run: () =>
      step(
        'Assign to',
        'Assign to…',
        stepOf(
          'assignee',
          'assignee',
          assignees,
          // The row of the current assignee, or "Unassigned" while there is none.
          (item) => (assigneeId === null ? item.value === NONE : item.value === assigneeId),
          (item) => assign(item.value),
        ),
      ),
  });

  if (myId && assigneeId !== myId && viewers.some((user) => user.id === myId)) {
    result.push({
      id: 'issue-actions:assign-to-me',
      title: 'Assign to me',
      group: 'issue',
      icon: IconUserPlus,
      reference: displayId,
      shortcut: 'issue.assign-to-me',
      // It assigns on Enter: `me` (for Members) or `to` must not reach it, only `assign…`.
      titleStartOnly: true,
      run: (menu) => {
        menu.close();
        const me = viewers.find((user) => user.id === myId);
        send(
          'issue.set_assignee',
          { issue_id: issue.id, assignee_id: myId },
          assigneeChangeText(me ? personLabel(me) : null),
        );
      },
    });
  }

  // A workspace with no label has nothing to pick: the picker's "Create label" isn't offered here.
  if (labels.some((label) => !label.is_group)) {
    const onIssue = new Set(applied.map((label) => label.id));
    result.push({
      id: 'issue-actions:labels',
      title: 'Add labels…',
      group: 'issue',
      icon: IconTag,
      reference: displayId,
      shortcut: 'issue.add-labels',
      keywords: ['label', 'tag', 'remove'],
      opensStep: true,
      run: () =>
        step(
          'Add labels',
          'Add labels…',
          // Picking a label that is on the issue takes it off: "Current" says which those are.
          labelItems(labels).map((item) => ({
            id: `issue-actions:label:${item.value}`,
            title: item.label,
            group: 'labels' as const,
            leading: (
              <span aria-hidden className="flex">
                {item.leading}
              </span>
            ),
            description: onIssue.has(item.value) ? 'On this issue' : undefined,
            checked: onIssue.has(item.value),
            run: (menu: CommandRunContext) => {
              menu.close();
              const current = [...onIssue];
              const next = onIssue.has(item.value)
                ? current.filter((id) => id !== item.value)
                : withLabel(labels, current, item.value);
              const names = labels.filter((label) => next.includes(label.id)).map((label) => label.name);
              send(
                onIssue.has(item.value) ? 'issue.remove_label' : 'issue.add_label',
                { issue_id: issue.id, label_id: item.value },
                labelsChangeText(names),
              );
            },
          })),
        ),
    });
  }

  if (milestones.length > 0) {
    result.push({
      id: 'issue-actions:set-milestone',
      title: 'Set milestone…',
      group: 'issue',
      icon: IconFlag,
      reference: displayId,
      opensStep: true,
      run: () =>
        milestoneStep({
          id: 'issue-actions:milestone',
          milestones,
          current: issue.milestone_id,
          pick: (milestone) =>
            send(
              'issue.set_milestone',
              { issue_id: issue.id, milestone_id: milestone?.id ?? null },
              milestoneChangeText(milestone?.name ?? null),
            ),
        }),
    });
  }

  if (scale !== 'none') {
    result.push({
      id: 'issue-actions:set-estimate',
      title: 'Set estimate…',
      group: 'issue',
      icon: IconTriangle,
      reference: displayId,
      keywords: ['points', 'size'],
      shortcut: 'issue.set-estimate',
      opensStep: true,
      run: () =>
        estimateStep({
          id: 'issue-actions:estimate',
          scale,
          current: issue.estimate,
          pick: (estimate) =>
            send('issue.set_estimate', { issue_id: issue.id, estimate }, estimateChangeText(scale, estimate)),
        }),
    });
  }

  if (today) {
    result.push({
      id: 'issue-actions:set-due-date',
      title: 'Set due date…',
      group: 'issue',
      icon: IconCalendar,
      reference: displayId,
      keywords: ['deadline'],
      shortcut: 'issue.set-due-date',
      opensStep: true,
      run: () =>
        dueDateStep({
          id: 'issue-actions:due',
          today,
          current: issue.due_date,
          pick: (date) =>
            send(
              'issue.set_due_date',
              { issue_id: issue.id, due_date: date },
              dueDateChangeText(date && dueLabel(date)),
            ),
        }),
    });
  }

  if (cycleChoices) {
    const { cycles, today } = cycleChoices;
    // An issue is in at most one cycle (P2): the rows are the cycles it isn't in, so every pick changes something.
    const others = cycles.filter((cycle) => cycle.id !== issue.cycle_id);
    if (others.length > 0) {
      result.push({
        id: 'issue-actions:add-to-cycle',
        title: 'Add to cycle…',
        group: 'issue',
        icon: IconRefresh,
        reference: displayId,
        keywords: ['sprint', 'cycle'],
        opensStep: true,
        run: () =>
          step(
            'Add to cycle',
            'Find a cycle…',
            others.map((cycle) => ({
              id: `issue-actions:cycle:${cycle.id}`,
              title: cycleOptionLabel(cycle, today),
              group: 'cycles' as const,
              leading: (
                <span aria-hidden>
                  <Icon as={IconRefresh} size={16} />
                </span>
              ),
              keywords: [cycleStage(cycle, today), cycleRange(cycle, today)],
              run: (menu: CommandRunContext) => {
                menu.close();
                send('issue.set_cycle', { issue_id: issue.id, cycle_id: cycle.id }, cycleChangeText(cycle));
              },
            })),
          ),
      });
    }
    if (issue.cycle_id !== null) {
      result.push({
        id: 'issue-actions:remove-from-cycle',
        title: 'Remove from cycle',
        group: 'issue',
        icon: IconRefresh,
        reference: displayId,
        // It acts on Enter: only `remove…` finds it, never a word of an issue's title (`cycle`, `sprint`).
        titleStartOnly: true,
        run: (menu) => {
          menu.close();
          send('issue.set_cycle', { issue_id: issue.id, cycle_id: null }, cycleChangeText(null));
        },
      });
    }
  }

  if (move && move.targets.length > 0) {
    const { targets, online, why, request } = move;
    // The picker's labels: a name two teams share gets the team's name.
    const names = new Map(flatten(projectSections(targets, true)).map((item) => [item.value, item.label]));
    result.push({
      id: 'issue-actions:move',
      title: 'Move to project…',
      group: 'issue',
      icon: IconArrowsExchange,
      reference: displayId,
      // Enter on it opens a step: only `move…` finds it, never a word of an issue's title (`transfer`, `team`, `project`).
      titleStartOnly: true,
      opensStep: true,
      // The new number comes from the server (ADR 0002): offline the row says so and does nothing.
      disabledReason: online ? undefined : why,
      run: () =>
        step(
          'Move to project',
          'Find a project…',
          targets.flatMap(({ team, projects }) =>
            projects.map((project) => ({
              id: `issue-actions:move:${project.id}`,
              title: names.get(project.id) ?? project.name,
              group: 'projects' as const,
              leading: (
                <span aria-hidden>
                  {project.id === team.default_project_id && !project.icon ? (
                    <Icon as={IconInbox} size={16} />
                  ) : (
                    <ProjectGlyph project={project} />
                  )}
                </span>
              ),
              keywords: [project.prefix, team.name],
              run: (menu: CommandRunContext) => {
                menu.close();
                menu.afterClose(() => request(project.id));
              },
            })),
          ),
        ),
    });
  }

  // "Subscribe" or "Unsubscribe", whichever the state is not (#442). It changes data on `Enter`, so only the start of its
  // title finds it: `subscribe` is a word an issue's title can hold.
  if (subscribed !== null) {
    result.push({
      id: SUBSCRIBE_COMMAND_ID,
      title: subscribed ? 'Unsubscribe' : 'Subscribe',
      group: 'issue',
      icon: subscribed ? IconBellOff : IconBell,
      reference: displayId,
      titleStartOnly: true,
      run: (menu) => {
        menu.close();
        send(
          subscribed ? 'issue.unsubscribe' : 'issue.subscribe',
          { issue_id: issue.id },
          subscriptionText(!subscribed, displayId),
        );
      },
    });
  }

  if (reminder) {
    result.push({
      id: REMINDER_COMMAND_IDS.set,
      title: 'Remind me…',
      group: 'issue',
      icon: IconAlarm,
      reference: displayId,
      shortcut: 'issue.remind',
      // Enter on it opens a dialog: only `remind…` finds it, never a word of an issue's title.
      titleStartOnly: true,
      run: (menu) => {
        menu.close();
        menu.afterClose(reminder.request);
      },
    });
    if (reminder.set) {
      result.push({
        id: REMINDER_COMMAND_IDS.remove,
        title: 'Remove reminder',
        group: 'issue',
        icon: IconAlarmOff,
        reference: displayId,
        titleStartOnly: true,
        run: (menu) => {
          menu.close();
          send('issue.set_reminder', { issue_id: issue.id, remind_at: null }, `Reminder removed from ${displayId}`);
        },
      });
    }
  }

  return result;
}

/**
 * Duplicate, archive and delete (#697). Each acts on `Enter` (delete after its question), so only the start of its
 * title finds it: never a word of an issue's title.
 */
export function lifecycleCommands({
  displayId,
  lifecycle,
  requestDelete,
}: {
  displayId: string;
  lifecycle: IssueLifecycle;
  /** Opens the confirmation, once the menu is gone. */
  requestDelete: () => void;
}): Command[] {
  const command = (id: string, title: string, icon: Command['icon'], action: () => void): Command => ({
    id: `issue-actions:${id}`,
    title,
    group: 'issue',
    icon,
    reference: displayId,
    titleStartOnly: true,
    run: (menu) => {
      menu.close();
      action();
    },
  });
  const duplicate = command('duplicate', 'Duplicate issue', IconCopyPlus, () => lifecycle.duplicate(false));
  const withSubIssues = command('duplicate-all', 'Duplicate with sub-issues', IconCopyPlus, () =>
    lifecycle.duplicate(true),
  );
  return [
    duplicate,
    ...(lifecycle.subIssues > 0 ? [withSubIssues] : []),
    lifecycle.archived
      ? command('unarchive', 'Unarchive issue', IconArchiveOff, lifecycle.unarchive)
      : command('archive', 'Archive issue', IconArchive, lifecycle.archive),
    {
      id: 'issue-actions:delete',
      title: 'Delete issue…',
      group: 'issue',
      icon: IconTrash,
      reference: displayId,
      titleStartOnly: true,
      run: (menu) => {
        menu.close();
        menu.afterClose(requestDelete);
      },
    },
  ];
}

/**
 * Copy issue ID, Copy link, Copy git branch name and Copy prompt (F18, #127; #693): they read the local copy, so unlike
 * the edits they are listed offline and while sync is stopped. Copy issue ID and the branch name are left out until the
 * server has numbered the issue.
 */
export function copyCommands({ copy, displayId }: { copy: IssueCopy; displayId: string }): Command[] {
  const command = (id: string, title: string, icon: Command['icon'], action: () => void): Command => ({
    id: `issue-actions:${id}`,
    title,
    group: 'issue',
    icon,
    reference: displayId,
    // No keywords: words like "link" or "key" are in issue titles, and Enter on them must open the issue, not copy.
    run: (menu) => {
      // Written at once, inside the key press or click: browsers allow the clipboard only while that gesture counts.
      menu.close();
      action();
    },
  });
  return [
    ...(copy.id === null ? [] : [command('copy-id', 'Copy issue ID', IconCopy, copy.copyId)]),
    command('copy-link', 'Copy link', IconLink, copy.copyLink),
    ...(copy.id === null
      ? []
      : [
          {
            ...command('copy-branch', 'Copy git branch name', IconGitBranch, copy.copyBranch),
            shortcut: 'issue.copy-branch' as const,
          },
        ]),
    command('copy-markdown', 'Copy as Markdown', IconMarkdown, copy.copyMarkdown),
    command('copy-prompt', 'Copy prompt', IconSparkles, copy.copyPrompt),
  ];
}

/**
 * Lists the commands of one issue in the command menu while it is mounted (F12, #194): the open issue's page renders it
 * with its issue, a list with its keyboard-selected row (`null` while none is selected: then nothing is listed), and a
 * board will with its selected card (#192). It reads the local copy, so the lists are those of the issue's project. While
 * the person can't change anything (sync stopped, no copy yet) it lists only the copy actions, like the pickers it mirrors. Renders
 * nothing. At most one is mounted at a time: a page has one issue in context.
 */
export function IssueCommands({ issueId, workspace }: { issueId: string | null; workspace: string }) {
  const { source, copy, dialog, remind } = useIssueCommandSource(issueId, workspace);
  useRegisterCommands(source);
  // Bound here and not with the commands: a context menu reads those too, and the key is for the issue of the page.
  useShortcut('issue.copy-branch', () => copy?.copyBranch(), { enabled: copy?.id != null });
  useShortcut('issue.remind', () => remind?.(), { enabled: remind !== undefined });
  return dialog;
}

/**
 * The commands of one issue and the dialogs they open (Move to project, Remind me), for the command menu
 * (`IssueCommands`) and the context menu of a row or card (#694). Whoever calls it renders `dialog`.
 */
export function useIssueCommandSource(issueId: string | null, workspace: string) {
  const needsConnection = useNeedsConnectionText();
  const issue = useIssue(issueId);
  const project = useRow('project', issue?.project_id);
  const viewers = useProjectViewers(issue?.project_id ?? '');
  const labels = useLabels();
  const applied = useIssueLabels(issueId ?? '');
  const myId = useSyncIdentity()?.userId;
  const subscribed = useIsSubscribed(myId, issue?.id);
  const { canEdit, mutate } = useIssueMutation();
  const archived = useIssueArchived(issueId);
  const moving = useMoveIssue(issueId ?? '');
  const lifecycle = useIssueLifecycle(issueId ?? '', workspace);
  // The issue the question was asked about, so a change of the selected row can't move it to another.
  const [deleting, setDeleting] = useState<{ id: string; key: string } | null>(null);
  const choices = useCycleChoices(issue?.project_id, issue?.cycle_id ?? null);
  const milestones = useMilestonesOf(issue?.project_id);
  const today = useToday();
  const scale = useEstimateScale(issue?.project_id);
  const teamStatuses = useIssueTeamStatuses(issue);
  const statusRow = useIssueStatus(issue).row;

  const copy = useIssueCopy(issueId, workspace);
  const relationSteps = useRelationSteps(issueId);
  const parentSteps = useParentSteps(issueId);
  const reminder = useReminder(myId, issue?.id);
  // The issue a reminder's time is being picked for.
  const [reminding, setReminding] = useState<string | null>(null);
  // Read by that id, not the row on screen: a remote change can move the selection while the dialog is open.
  const picked = useReminder(myId, reminding ?? undefined);
  const pickedIssue = useIssue(reminding);
  const pickedProject = useRow('project', pickedIssue?.project_id);
  const stopReminding = useCallback(() => setReminding(null), []);
  const requested = issue && myId && canEdit ? issue.id : undefined;
  const remind = useMemo(() => (requested === undefined ? undefined : () => setReminding(requested)), [requested]);
  const reminderSet = reminder !== null;

  const source = useMemo<CommandSource | null>(() => {
    if (!issue || !project) return null;
    const displayId = issueKey(project.prefix, issue);
    const send: Send = (name, args, announcement) => void mutate(name, args, announcement);
    const move = !hasIssueNumber(issue)
      ? undefined
      : { targets: moving.targets, online: moving.online, why: needsConnection, request: moving.request };
    const all = canEdit
      ? [
          ...issueCommands({
            issue,
            displayId,
            myId,
            viewers,
            labels,
            applied,
            send,
            subscribed,
            reminder: remind && { set: reminderSet, request: remind },
            cycleChoices: choices,
            milestones,
            today,
            scale,
            move,
            teamStatuses,
            statusRow,
          }),
          ...(relationSteps ? relationCommands({ displayId, steps: relationSteps }) : []),
          ...(parentSteps ? parentCommands({ displayId, steps: parentSteps }) : []),
          ...lifecycleCommands({
            displayId,
            lifecycle,
            requestDelete: () => setDeleting({ id: issue.id, key: displayId }),
          }),
        ]
      : [];
    // An archived project is read-only; following an issue or being reminded of it changes nothing in it.
    const edits = archived ? all.filter((command) => PERSONAL_COMMAND_IDS.has(command.id)) : all;
    return { id: 'issue-actions', commands: [...edits, ...(copy ? copyCommands({ copy, displayId }) : [])] };
  }, [
    issue,
    project,
    canEdit,
    archived,
    mutate,
    myId,
    viewers,
    labels,
    applied,
    subscribed,
    choices,
    today,
    scale,
    copy,
    moving.targets,
    moving.online,
    needsConnection,
    moving.request,
    relationSteps,
    parentSteps,
    lifecycle,
    teamStatuses,
    statusRow,
    remind,
    reminderSet,
    milestones,
  ]);

  const dialog = (
    <>
      {moving.dialog}
      <LazyTimeChoiceDialog
        title="Remind me"
        open={reminding !== null}
        onClose={stopReminding}
        onPick={(at) => {
          if (!reminding || !pickedIssue || !pickedProject) return;
          void mutate(
            'issue.set_reminder',
            { issue_id: reminding, remind_at: at.toISOString() },
            `Reminder for ${issueKey(pickedProject.prefix, pickedIssue)} set: ${timeLabel(at)}`,
          );
        }}
        current={
          picked
            ? {
                at: picked.remind_at,
                removeLabel: 'Remove reminder',
                remove: () => void mutate('issue.set_reminder', { issue_id: picked.issue_id, remind_at: null }),
              }
            : undefined
        }
      />
      <DeleteIssueDialog
        open={deleting !== null && deleting.id === issueId}
        onOpenChange={(open) => {
          if (!open) setDeleting(null);
        }}
        title={`Delete ${deleting?.key}?`}
        count={1}
        subIssues={lifecycle.subIssues}
        onConfirm={lifecycle.remove}
      />
    </>
  );

  return { source, copy, dialog, remind };
}

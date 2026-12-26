'use client';

import {
  IconArchive,
  IconArrowsExchange,
  IconBell,
  IconBellOff,
  IconCalendar,
  IconCircleDashed,
  IconFlag,
  IconInbox,
  IconRefresh,
  IconTag,
  IconTrash,
  IconTriangle,
  IconUser,
  IconUserPlus,
} from '@tabler/icons-react';
import { issuePrioritySchema } from '@thrustq/shared';
import { useCallback, useMemo, useState } from 'react';
import { dueLabel } from '../lib/board/format-due';
import type { Command, CommandRunContext, CommandSource, CommandStep } from '../lib/command-menu/commands';
import { cycleChangeText, cycleOptionLabel, cycleRange, cycleStage } from '../lib/cycle/cycles';
import { skippedText } from '../lib/issue/archived';
import {
  assigneeRequests,
  bulkAnnouncement,
  commonValue,
  cycleRequests,
  dueDateRequests,
  estimateRequests,
  issuesText,
  labelOnAll,
  labelRequests,
  milestoneRequests,
  parentRequests,
  priorityRequests,
  statusRequests,
  subscribeRequests,
} from '../lib/issue/bulk';
import { moveRequests } from '../lib/issue/bulk-move';
import { assigneeChangeText, priorityChangeText, statusChangeText } from '../lib/issue/change-announcement';
import { dueDateChangeText } from '../lib/issue/due-date';
import { estimateChangeText } from '../lib/issue/estimate';
import { archiveRequests, deleteRequests, stayingSubIssues } from '../lib/issue/lifecycle';
import { ISSUE_JUMP_LIMIT, searchIssues } from '../lib/issue/search';
import { parentRemovedText, parentSetText } from '../lib/issue/sub-issues';
import { useEditableIssueIds } from '../lib/issue/use-archived';
import { useBulkChange } from '../lib/issue/use-bulk-change';
import { useSharedEstimateScale } from '../lib/issue/use-estimate-scale';
import { selectSubscribed } from '../lib/notification/subscription';
import { useCommonTeamStatuses } from '../lib/status/use-statuses';
import {
  personLabel,
  Query,
  selectProjectViewers,
  useLabels,
  useMilestonesOf,
  useMoveTargets,
  useQuery,
  useStore,
} from '../lib/store';
import { useSyncIdentity } from '../lib/sync/provider';
import { useNeedsConnectionText } from '../lib/sync/use-needs-connection-text';
import { toast } from '../lib/toast';
import { assigneeOfValue, assigneeSections, NONE } from './assignee-picker';
import { useCommonViewers, useIssues, useLabelsOf } from './bulk-pickers';
import { useRegisterCommands } from './command-menu-provider';
import { ConfirmDialog } from './confirm-dialog';
import { useCycleChoices } from './cycle-picker';
import { DeleteIssueDialog } from './delete-issue-dialog';
import { dueDateStep, useToday } from './due-date-picker';
import { estimateStep } from './estimate-picker';
import { Icon } from './icon';
import { parentIcons } from './issue-parent-commands';
import { IssueStatusIcon } from './issue-status-icon';
import { labelItems } from './labels-picker';
import { milestoneChangeText, milestoneStep } from './milestone-picker';
import type { PickerItem, PickerSection } from './picker';
import { priorityItems } from './priority-picker';
import { ProjectGlyph } from './project-icon';
import { projectSections } from './project-picker';
import { statusPicker } from './status-picker';

const flatten = (items: readonly PickerItem[] | readonly PickerSection[]): PickerItem[] =>
  items.flatMap((entry) => ('items' in entry ? [...entry.items] : [entry]));

type MoveTarget = { id: string; name: string; prefix: string };

/**
 * The commands of the marked issues of a list or board (bulk edit, #453, P16), in the command menu while they are
 * mounted: Set status…, Set priority…, Assign to…, Assign to me, Add labels…, Set estimate…, Set due date…, the cycle, parent and
 * subscription commands (#702) and Move to project…, the commands of one issue (`IssueCommands`) with the same steps,
 * rows and keys, each naming how many issues it acts on ("3 issues").
 * Picking sends the normal mutation of each issue as one push (`useBulkChange`), also offline; Move to project needs
 * the server (the new numbers) and asks once. Nothing is listed for no marked issue or while the person can't change
 * anything. Renders the move's confirmation dialog, nothing else. At most one of this and `IssueCommands` is mounted
 * with something: the list passes `IssueCommands` no issue while issues are marked.
 */
export function BulkIssueCommands({ issueIds }: { issueIds: readonly string[] }) {
  // Nothing marked, nothing read: the list mounts this always, and most of the time nothing is selected.
  return issueIds.length === 0 ? null : <EditableIssueCommands issueIds={issueIds} />;
}

/** The commands change the marked issues that can be changed: those of an archived project are left out. */
function EditableIssueCommands({ issueIds }: { issueIds: readonly string[] }) {
  const editable = useEditableIssueIds(issueIds);
  return <MarkedIssueCommands issueIds={editable} skipped={issueIds.length - editable.length} />;
}

function MarkedIssueCommands({ issueIds, skipped }: { issueIds: readonly string[]; skipped: number }) {
  const { source, dialog } = useMarkedCommandSource(issueIds, skipped);
  useRegisterCommands(source);
  return dialog;
}

/** The same commands and dialog for the context menu of a marked row or card (#694). Whoever calls it renders `dialog`. */
export function useBulkCommandSource(issueIds: readonly string[]) {
  const editable = useEditableIssueIds(issueIds);
  return useMarkedCommandSource(editable, issueIds.length - editable.length);
}

function useMarkedCommandSource(issueIds: readonly string[], skipped: number) {
  const needsConnection = useNeedsConnectionText();
  const store = useStore();
  const issues = useIssues(issueIds);
  const labels = useLabels();
  const labelsOf = useLabelsOf(issueIds);
  const myId = useSyncIdentity()?.userId;
  const { canEdit, online, run: send } = useBulkChange();
  const run = useCallback<typeof send>(
    async (requests, announcement) => {
      const sent = await send(requests, announcement);
      if (sent && skipped > 0) toast(skippedText(skipped));
      return sent;
    },
    [send, skipped],
  );
  const projectIds = useMemo(() => [...new Set(issues.map((issue) => issue.project_id))], [issues]);
  const viewers = useCommonViewers(projectIds);
  const moveTargets = useMoveTargets(myId, commonValue(issues, (issue) => issue.project_id) ?? '');
  const today = useToday();
  const milestones = useMilestonesOf(commonValue(issues, (issue) => issue.project_id));
  const scale = useSharedEstimateScale(projectIds);
  const teamStatuses = useCommonTeamStatuses(issues);
  /** Cycles belong to a team: they are offered while every issue is in one team's projects. */
  const sameTeam = useQuery(`same-team:${projectIds.join(',')}`, (query) => {
    const [first, ...others] = projectIds.map((id) => query.row('project', id)?.team_id);
    return first !== undefined && others.every((team) => team === first);
  });
  const choices = useCycleChoices(
    sameTeam ? projectIds[0] : null,
    commonValue(issues, (issue) => issue.cycle_id) ?? null,
  );
  const withSubIssues = useQuery(`with-sub-issues:${issueIds.join(',')}`, (query) =>
    issueIds.filter((id) => query.ids('issuesByParent', id).length > 0),
  );
  const subscribed = useQuery(`subscribed-of:${myId}:${issueIds.join(',')}`, (query) =>
    myId ? issueIds.filter((id) => selectSubscribed(query, myId, id)) : [],
  );
  const [target, setTarget] = useState<(MoveTarget & { moving: number; unassigned: number }) | null>(null);
  /** The question before a delete: how many sub-issues stay behind, while it is asked. */
  const [deleting, setDeleting] = useState<{ subIssues: number } | null>(null);

  const requestDelete = useCallback(() => {
    setDeleting({ subIssues: stayingSubIssues(new Query(store), issues).length });
  }, [issues, store]);

  const requestMove = useCallback(
    (projectId: string) => {
      const picked = moveTargets.flatMap(({ projects }) => projects).find((project) => project.id === projectId);
      if (!picked) return;
      const query = new Query(store);
      const sees = new Set(selectProjectViewers(query, projectId).map((user) => user.id));
      const moving = moveRequests(issues, projectId).length;
      if (moving === 0) {
        toast(`No issue can move to ${picked.name}.`);
        return;
      }
      const unassigned = issues.filter((issue) => issue.assignee_id !== null && !sees.has(issue.assignee_id)).length;
      setTarget({ id: picked.id, name: picked.name, prefix: picked.prefix, moving, unassigned });
    },
    [issues, moveTargets, store],
  );

  const source = useMemo<CommandSource | null>(() => {
    if (!canEdit || issues.length === 0) return null;
    const count = issues.length;
    const reference = issuesText(count);
    const sent = (requests: ReturnType<typeof statusRequests>, change: string) =>
      void run(requests, bulkAnnouncement(change, count));
    const step = (title: string, placeholder: string, commands: Command[]): CommandStep => ({
      title,
      placeholder,
      commands,
    });
    const stepOf = (
      id: string,
      group: Command['group'],
      items: readonly PickerItem[],
      current: (item: PickerItem) => boolean,
      pick: (item: PickerItem) => void,
    ): Command[] =>
      items.map((item) => ({
        id: `bulk-actions:${id}:${item.value}`,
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

    const statuses = statusPicker(teamStatuses);
    const status = commonValue(issues, (issue) => (teamStatuses.length > 0 ? issue.status_id : issue.status));
    const priority = commonValue(issues, (issue) => issue.priority);
    const assigneeId = commonValue(issues, (issue) => issue.assignee_id);
    const result: Command[] = [
      {
        id: 'bulk-actions:set-status',
        title: 'Set status…',
        group: 'issue',
        icon: IconCircleDashed,
        reference,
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
              (item) => item.value === status,
              (item) => {
                const choice = statuses.choiceOf(item.value);
                if (choice)
                  sent(
                    statusRequests(issues, choice.category, choice.id),
                    statusChangeText(choice.category, choice.name),
                  );
              },
            ),
          ),
      },
      {
        id: 'bulk-actions:set-priority',
        title: 'Set priority…',
        group: 'issue',
        icon: IconFlag,
        reference,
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
              (item) => item.value === priority,
              (item) => {
                const next = issuePrioritySchema.safeParse(item.value);
                if (next.success) sent(priorityRequests(issues, next.data), priorityChangeText(next.data));
              },
            ),
          ),
      },
    ];

    const assign = (value: string) => {
      const next = assigneeOfValue(value, myId);
      if (next === undefined) return;
      const person = next === null ? null : viewers.find((user) => user.id === next);
      sent(assigneeRequests(issues, next), assigneeChangeText(person ? personLabel(person) : null));
    };
    result.push({
      id: 'bulk-actions:assign',
      title: 'Assign to…',
      group: 'issue',
      icon: IconUser,
      reference,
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
            flatten(assigneeSections(viewers, myId, assigneeId === undefined ? null : assigneeId)).filter(
              (item) => !item.disabled,
            ),
            (item) =>
              assigneeId === undefined ? false : assigneeId === null ? item.value === NONE : item.value === assigneeId,
            (item) => assign(item.value),
          ),
        ),
    });

    if (myId && viewers.some((user) => user.id === myId) && issues.some((issue) => issue.assignee_id !== myId)) {
      result.push({
        id: 'bulk-actions:assign-to-me',
        title: 'Assign to me',
        group: 'issue',
        icon: IconUserPlus,
        reference,
        shortcut: 'issue.assign-to-me',
        titleStartOnly: true,
        run: (menu) => {
          menu.close();
          assign('me');
        },
      });
    }

    if (labels.length > 0) {
      result.push({
        id: 'bulk-actions:labels',
        title: 'Add labels…',
        group: 'issue',
        icon: IconTag,
        reference,
        shortcut: 'issue.add-labels',
        keywords: ['label', 'tag', 'remove'],
        opensStep: true,
        run: () =>
          step(
            'Add labels',
            'Add labels…',
            // A label on every issue comes off every one, any other goes on the issues that lack it.
            labelItems(labels).map((item) => {
              const onAll = labelOnAll(issues, item.value, labelsOf);
              return {
                id: `bulk-actions:label:${item.value}`,
                title: item.label,
                group: 'labels' as const,
                leading: (
                  <span aria-hidden className="flex">
                    {item.leading}
                  </span>
                ),
                description: onAll ? 'On every issue' : undefined,
                checked: onAll,
                run: (menu: CommandRunContext) => {
                  menu.close();
                  sent(
                    labelRequests(issues, item.value, labelsOf),
                    `${onAll ? 'Removed' : 'Added'} label ${item.label}`,
                  );
                },
              };
            }),
          ),
      });
    }

    // Milestones belong to a project: offered while every issue is in one that has some.
    if (milestones.length > 0) {
      result.push({
        id: 'bulk-actions:set-milestone',
        title: 'Set milestone…',
        group: 'issue',
        icon: IconFlag,
        reference,
        opensStep: true,
        run: () =>
          milestoneStep({
            id: 'bulk-actions:milestone',
            milestones,
            current: commonValue(issues, (issue) => issue.milestone_id),
            pick: (milestone) =>
              sent(milestoneRequests(issues, milestone?.id ?? null), milestoneChangeText(milestone?.name ?? null)),
          }),
      });
    }

    if (scale !== 'none') {
      result.push({
        id: 'bulk-actions:set-estimate',
        title: 'Set estimate…',
        group: 'issue',
        icon: IconTriangle,
        reference,
        keywords: ['points', 'size'],
        shortcut: 'issue.set-estimate',
        opensStep: true,
        run: () =>
          estimateStep({
            id: 'bulk-actions:estimate',
            scale,
            current: commonValue(issues, (issue) => issue.estimate),
            pick: (estimate) => sent(estimateRequests(issues, estimate), estimateChangeText(scale, estimate)),
          }),
      });
    }

    result.push({
      id: 'bulk-actions:set-due-date',
      title: 'Set due date…',
      group: 'issue',
      icon: IconCalendar,
      reference,
      keywords: ['deadline'],
      shortcut: 'issue.set-due-date',
      opensStep: true,
      run: () =>
        dueDateStep({
          id: 'bulk-actions:due',
          today,
          current: commonValue(issues, (issue) => issue.due_date),
          pick: (date) => sent(dueDateRequests(issues, date), dueDateChangeText(date && dueLabel(date))),
        }),
    });

    // A cycle every issue is in already would change nothing.
    const cycles = sameTeam
      ? choices.cycles.filter((cycle) => issues.some((issue) => issue.cycle_id !== cycle.id))
      : [];
    if (cycles.length > 0) {
      result.push({
        id: 'bulk-actions:add-to-cycle',
        title: 'Add to cycle…',
        group: 'issue',
        icon: IconRefresh,
        reference,
        keywords: ['sprint', 'cycle'],
        opensStep: true,
        run: () =>
          step(
            'Add to cycle',
            'Find a cycle…',
            cycles.map((cycle) => ({
              id: `bulk-actions:cycle:${cycle.id}`,
              title: cycleOptionLabel(cycle, choices.today),
              group: 'cycles' as const,
              leading: (
                <span aria-hidden>
                  <Icon as={IconRefresh} size={16} />
                </span>
              ),
              keywords: [cycleStage(cycle, choices.today), cycleRange(cycle, choices.today)],
              run: (menu: CommandRunContext) => {
                menu.close();
                sent(cycleRequests(issues, cycle.id), cycleChangeText(cycle));
              },
            })),
          ),
      });
    }
    if (issues.some((issue) => issue.cycle_id !== null)) {
      result.push({
        id: 'bulk-actions:remove-from-cycle',
        title: 'Remove from cycle',
        group: 'issue',
        icon: IconRefresh,
        reference,
        titleStartOnly: true,
        run: (menu) => {
          menu.close();
          sent(cycleRequests(issues, null), cycleChangeText(null));
        },
      });
    }

    // A parent is in the same project, so there is one to find only while the issues are in one project.
    const projectId = commonValue(issues, (issue) => issue.project_id);
    const nested = new Set(withSubIssues);
    if (myId && projectId !== undefined && issues.some((issue) => !nested.has(issue.id))) {
      const selected = new Set(issues.map((issue) => issue.id));
      const parentId = commonValue(issues, (issue) => issue.parent_id);
      const search = (text: string): Command[] =>
        searchIssues(new Query(store), myId, text, { limit: Number.MAX_SAFE_INTEGER })
          .filter(({ issue }) => issue.project_id === projectId && issue.parent_id === null && !selected.has(issue.id))
          .slice(0, ISSUE_JUMP_LIMIT)
          .map(({ issue: parent, key }) => ({
            id: `bulk-actions:parent:${parent.id}`,
            title: parent.title,
            reference: key,
            description: parent.id === parentId ? 'Current' : undefined,
            group: 'issues' as const,
            leading: <IssueStatusIcon issue={parent} />,
            run: (menu: CommandRunContext) => {
              menu.close();
              const requests = parentRequests(issues, parent.id, (id) => nested.has(id));
              // Not `sent`: the toast below says how many are left out, so this counts only those that move.
              void run(requests, bulkAnnouncement(parentSetText(key), requests.length));
              const left = issues.filter((issue) => nested.has(issue.id)).length;
              if (left > 0)
                toast(`${issuesText(left)} with sub-issues left as ${left === 1 ? 'it was' : 'they were'}.`);
            },
          }));
      result.push({
        id: 'bulk-actions:set-parent',
        title: 'Set parent…',
        group: 'issue',
        icon: parentIcons.setParent,
        reference,
        titleStartOnly: true,
        opensStep: true,
        run: () => ({ title: 'Parent', placeholder: 'Find the parent issue…', commands: [], search }),
      });
    }
    if (issues.some((issue) => issue.parent_id !== null)) {
      result.push({
        id: 'bulk-actions:remove-parent',
        title: 'Remove parent',
        group: 'issue',
        icon: parentIcons.removeParent,
        reference,
        titleStartOnly: true,
        run: (menu) => {
          menu.close();
          sent(
            parentRequests(issues, null, () => false),
            parentRemovedText,
          );
        },
      });
    }

    if (moveTargets.length > 0) {
      const names = new Map(flatten(projectSections(moveTargets, true)).map((item) => [item.value, item.label]));
      result.push({
        id: 'bulk-actions:move',
        title: 'Move to project…',
        group: 'issue',
        icon: IconArrowsExchange,
        reference,
        titleStartOnly: true,
        opensStep: true,
        // The new numbers come from the server (ADR 0002): offline the row says so and does nothing.
        disabledReason: online ? undefined : needsConnection,
        run: () =>
          step(
            'Move to project',
            'Find a project…',
            moveTargets.flatMap(({ team, projects }) =>
              projects.map((project) => ({
                id: `bulk-actions:move:${project.id}`,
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
                  menu.afterClose(() => requestMove(project.id));
                },
              })),
            ),
          ),
      });
    }
    // Both while the issues differ. Only the start of the title finds them: they change data on `Enter`.
    if (myId) {
      const following = new Set(subscribed);
      for (const wanted of [true, false]) {
        const requests = subscribeRequests(issues, wanted, (id) => following.has(id));
        if (requests.length === 0) continue;
        const title = wanted ? 'Subscribe' : 'Unsubscribe';
        result.push({
          id: `bulk-actions:${title.toLowerCase()}`,
          title,
          group: 'issue',
          icon: wanted ? IconBell : IconBellOff,
          reference,
          titleStartOnly: true,
          run: (menu) => {
            menu.close();
            void run(requests, bulkAnnouncement(wanted ? 'Subscribed' : 'Unsubscribed', requests.length));
          },
        });
      }
    }
    // Archive and delete (#697). Both change data on `Enter`, so only the start of their title finds them.
    const toArchive = archiveRequests(issues);
    if (toArchive.length > 0) {
      result.push({
        id: 'bulk-actions:archive',
        title: 'Archive issues',
        group: 'issue',
        icon: IconArchive,
        reference,
        titleStartOnly: true,
        run: (menu) => {
          menu.close();
          sent(toArchive, 'Archived');
        },
      });
    }
    result.push({
      id: 'bulk-actions:delete',
      title: 'Delete issues…',
      group: 'issue',
      icon: IconTrash,
      reference,
      titleStartOnly: true,
      run: (menu) => {
        menu.close();
        menu.afterClose(requestDelete);
      },
    });
    return { id: 'bulk-actions', commands: result };
  }, [
    canEdit,
    online,
    issues,
    labels,
    labelsOf,
    myId,
    viewers,
    moveTargets,
    today,
    scale,
    sameTeam,
    choices,
    withSubIssues,
    subscribed,
    store,
    run,
    requestMove,
    requestDelete,
    needsConnection,
    teamStatuses,
    milestones,
  ]);

  const move = async () => {
    if (!target) return;
    const requests = moveRequests(issues, target.id);
    const sent = await run(requests, bulkAnnouncement(`Moved to ${target.name}`, requests.length));
    const outcomes = await sent?.outcomes;
    // A refusal is told in the one notice of the change; only the success has no other voice.
    const moved = outcomes?.filter((outcome) => outcome.status === 'applied').length ?? 0;
    if (moved > 0)
      toast(
        `${moved === requests.length ? '' : `${moved} of `}${issuesText(requests.length)} moved to ${target.name}.`,
      );
  };

  const body = target
    ? `${issuesText(target.moving)} will get a new ID in ${target.name}. Links to the old IDs will keep working.` +
      (target.unassigned > 0
        ? ` ${target.unassigned === 1 ? '1 assignee' : `${target.unassigned} assignees`} can't see ${target.name} and will be unassigned.`
        : '')
    : '';

  const dialog = (
    <>
      <ConfirmDialog
        open={target !== null}
        onOpenChange={(next) => {
          if (!next) setTarget(null);
        }}
        title={`Move ${target ? issuesText(target.moving) : ''} to ${target?.name ?? ''}?`}
        confirmLabel="Move issues"
        onConfirm={move}
        unavailable={online ? undefined : needsConnection}
      >
        {body}
      </ConfirmDialog>
      <DeleteIssueDialog
        open={deleting !== null}
        onOpenChange={(open) => {
          if (!open) setDeleting(null);
        }}
        title={`Delete ${issuesText(issues.length)}?`}
        count={issues.length}
        subIssues={deleting?.subIssues ?? 0}
        onConfirm={() => void run(deleteRequests(issues), bulkAnnouncement('Deleted', issues.length))}
      />
    </>
  );

  return { source, dialog };
}

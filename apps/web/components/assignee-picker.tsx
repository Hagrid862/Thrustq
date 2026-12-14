'use client';

import { IconUser } from '@tabler/icons-react';
import type { SyncRow } from '@thrustq/shared';
import { useMemo } from 'react';
import { assigneeChangeText } from '../lib/issue/change-announcement';
import { useIssueMutation } from '../lib/issue/use-issue-mutation';
import { personLabel, useIssue, useProjectViewers } from '../lib/store';
import { useSyncIdentity } from '../lib/sync/provider';
import { Avatar } from './avatar';
import { Icon } from './icon';
import type { IssuePickerProps } from './issue-picker';
import { Picker, type PickerSection } from './picker';

/** The values of the two rows that aren't people. A user ID is a UUID, so neither can clash with one. */
export const ME = 'me';
export const NONE = 'none';

/** What an assignee row's value means: a person's ID, or `null` for "Unassigned". `undefined` for "Assign to me" with no identity. */
export function assigneeOfValue(value: string, myId: string | undefined): string | null | undefined {
  if (value === ME) return myId;
  return value === NONE ? null : value;
}

/**
 * The picker's rows: "Assign to me" (when the person can see the project), "Unassigned", then the people who can see it.
 * `assigneeId` is the one checked; "Assign to me" is disabled while it is already them.
 */
export function assigneeSections(
  viewers: readonly SyncRow<'user'>[],
  myId: string | undefined,
  assigneeId: string | null,
): PickerSection[] {
  const canAssignMe = viewers.some((user) => user.id === myId);
  return [
    ...(canAssignMe
      ? [
          {
            id: 'me',
            items: [
              {
                value: ME,
                label: 'Assign to me',
                leading: <Icon as={IconUser} />,
                shortcut: 'issue.assign-to-me' as const,
                // Already yours: nothing to do, and the person's own row below shows the check.
                disabled: assigneeId === myId,
              },
            ],
          },
        ]
      : []),
    { id: 'none', items: [{ value: NONE, label: 'Unassigned', leading: <Icon as={IconUser} /> }] },
    {
      id: 'people',
      items: viewers.map((user) => ({
        value: user.id,
        label: personLabel(user),
        keywords: [user.email],
        leading: <Avatar name={personLabel(user)} userId={user.id} size={16} />,
      })),
    },
  ];
}

/**
 * The assignee picker (F8, `A`): "Assign to me" with its `I` keycap, "Unassigned", then the people who can see the
 * issue's project (the permission rule on the local copy), by name. The current assignee is checked. Picking sets the
 * assignee at once (`issue.set_assignee`, works offline) and closes.
 */
export function AssigneePicker({ issueId, trigger, open, onOpenChange, returnFocusTo }: IssuePickerProps) {
  const issue = useIssue(issueId);
  const viewers = useProjectViewers(issue?.project_id ?? '');
  const myId = useSyncIdentity()?.userId;
  const { canEdit, mutate } = useIssueMutation();
  const assigneeId = issue?.assignee_id ?? null;

  const sections = useMemo(() => assigneeSections(viewers, myId, assigneeId), [viewers, myId, assigneeId]);

  if (!issue) return trigger;

  const pick = (value: string | null) => {
    if (value === null) return;
    const next = assigneeOfValue(value, myId);
    if (next === undefined || next === assigneeId) return;
    const person = next === null ? null : viewers.find((user) => user.id === next);
    void mutate(
      'issue.set_assignee',
      { issue_id: issueId, assignee_id: next },
      assigneeChangeText(person ? personLabel(person) : null),
    );
  };

  return (
    <Picker
      label="Assign to"
      placeholder="Assign to…"
      items={sections}
      value={assigneeId ?? NONE}
      onValueChange={pick}
      trigger={trigger}
      open={open}
      onOpenChange={onOpenChange}
      returnFocusTo={returnFocusTo}
      disabled={!canEdit}
    />
  );
}

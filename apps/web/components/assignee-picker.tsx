'use client';

import { IconUser } from '@tabler/icons-react';
import { useMemo } from 'react';
import { useIssueMutation } from '../lib/issue/use-issue-mutation';
import { personLabel, useIssue, useProjectViewers } from '../lib/store';
import { useSyncIdentity } from '../lib/sync/provider';
import { Avatar } from './avatar';
import { Icon } from './icon';
import type { IssuePickerProps } from './issue-picker';
import { Picker, type PickerSection } from './picker';

/** The values of the two rows that aren't people. A user ID is a UUID, so neither can clash with one. */
const ME = 'me';
const NONE = 'none';

/**
 * The assignee picker (F8, `A`): "Assign to me" with its `I` keycap, "Unassigned", then the people who can see the
 * issue's project (the permission rule on the local copy), by name. The current assignee is checked. Picking sets the
 * assignee at once (`issue.set_assignee`, works offline) and closes.
 */
export function AssigneePicker({ issueId, trigger, open, onOpenChange }: IssuePickerProps) {
  const issue = useIssue(issueId);
  const viewers = useProjectViewers(issue?.project_id ?? '');
  const myId = useSyncIdentity()?.userId;
  const { canEdit, mutate } = useIssueMutation();
  const assigneeId = issue?.assignee_id ?? null;

  const sections = useMemo((): PickerSection[] => {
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
  }, [viewers, myId, assigneeId]);

  if (!issue) return trigger;

  const pick = (value: string | null) => {
    if (value === null) return;
    const next = value === ME ? (myId ?? null) : value === NONE ? null : value;
    if (value === ME && !myId) return;
    if (next === assigneeId) return;
    void mutate('issue.set_assignee', { issue_id: issueId, assignee_id: next });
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
      disabled={!canEdit}
    />
  );
}

import type { PickerOption } from '@lurtia/lurt-native';
import type { IssuePriority, MemberList, TeamStatusRef } from '@thrustq/shared';
import { PRIORITY_NAMES, PRIORITY_ORDER, statusChoices } from '../../lib/issue-meta';
import { PriorityIcon, StatusIcon } from '../../ui/issue-icons';
import { PersonAvatar } from '../../ui/person-avatar';

/** The value of "Unassigned" in a picker, which has no `null`. */
export const UNASSIGNED = 'none';

export const statusOptions = (teamId: string, teamStatuses: readonly TeamStatusRef[]): PickerOption[] =>
  statusChoices(teamId, teamStatuses).map(({ value, label, status }) => ({
    value,
    label,
    leading: <StatusIcon status={status} size={16} />,
  }));

export const priorityOptions = (): PickerOption[] =>
  PRIORITY_ORDER.map((priority: IssuePriority) => ({
    value: priority,
    label: PRIORITY_NAMES[priority],
    leading: <PriorityIcon priority={priority} size={16} />,
  }));

export const assigneeOptions = (members: MemberList['members'], meId: string): PickerOption[] => [
  { value: UNASSIGNED, label: 'Unassigned' },
  // The person themselves first, the usual choice, then by name.
  ...[...members]
    .sort(
      (a, b) =>
        Number(b.user_id === meId) - Number(a.user_id === meId) || (a.name ?? a.email).localeCompare(b.name ?? b.email),
    )
    .map((member) => ({
      value: member.user_id,
      label: member.name ?? member.email,
      description: member.name ? member.email : undefined,
      keywords: [member.email],
      leading: <PersonAvatar person={{ id: member.user_id, name: member.name ?? member.email }} avatarSize="xs" />,
    })),
];

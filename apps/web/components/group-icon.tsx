'use client';

import { IconRefresh, IconSquareRounded, IconTag, IconTriangle, IconUser } from '@tabler/icons-react';
import { issuePrioritySchema, issueStatusSchema } from '@thrustq/shared';
import type { GroupRef } from '../lib/display/groups';
import { personLabel, useRow, useUser } from '../lib/store';
import { Avatar } from './avatar';
import { Icon } from './icon';
import { LabelDot } from './label-chip';
import { PriorityIcon } from './priority-icon';
import { StatusIcon } from './status-icon';

function AssigneeIcon({ userId }: { userId: string }) {
  const user = useUser(userId);
  if (!user) return <Icon as={IconUser} className="shrink-0 text-text-tertiary" />;
  return <Avatar name={personLabel(user)} userId={user.id} size={16} />;
}

function LabelIcon({ labelId }: { labelId: string }) {
  const label = useRow('label', labelId);
  if (!label) return <Icon as={IconTag} className="shrink-0 text-text-tertiary" />;
  return <LabelDot color={label.color} />;
}

function TeamStatusGroupIcon({ category, id }: NonNullable<GroupRef['status']>) {
  const row = useRow('team_status', id);
  return <StatusIcon status={category} name={row?.name} color={row?.color} aria-hidden />;
}

/** The mark before a group's name, on a list header and a board column. Decorative: the name goes with it. */
export function GroupIcon({ grouping, value, status }: GroupRef) {
  switch (grouping) {
    case 'status':
      if (status) return <TeamStatusGroupIcon {...status} />;
      return <StatusIcon status={issueStatusSchema.parse(value)} aria-hidden />;
    case 'priority':
      return <PriorityIcon priority={issuePrioritySchema.parse(value)} aria-hidden />;
    case 'assignee':
      if (value) return <AssigneeIcon userId={value} />;
      return <Icon as={IconUser} className="shrink-0 text-text-tertiary" />;
    case 'label':
      if (value) return <LabelIcon labelId={value} />;
      return <Icon as={IconTag} className="shrink-0 text-text-tertiary" />;
    case 'project':
      return <Icon as={IconSquareRounded} className="shrink-0 text-text-tertiary" />;
    case 'cycle':
      return <Icon as={IconRefresh} className="shrink-0 text-text-tertiary" />;
    case 'estimate':
      return <Icon as={IconTriangle} className="shrink-0 text-text-tertiary" />;
    case 'none':
      return null;
  }
}

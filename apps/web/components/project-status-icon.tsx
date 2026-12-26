import { IconPlayerPause } from '@tabler/icons-react';
import type { ProjectStatus } from '@thrustq/shared';
import { Icon } from './icon';
import { StatusIcon } from './status-icon';

const shapes = {
  backlog: 'backlog',
  planned: 'todo',
  in_progress: 'in_progress',
  completed: 'done',
  canceled: 'canceled',
} as const;

/** A project status's mark, in the shapes of the issue statuses. Decoration: the status's name stands beside it. */
export function ProjectStatusIcon({ status }: { status: ProjectStatus }) {
  if (status === 'paused') return <Icon as={IconPlayerPause} size={14} className="shrink-0 text-text-tertiary" />;
  return <StatusIcon status={shapes[status]} aria-hidden />;
}

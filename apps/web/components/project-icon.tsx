import {
  IconBolt,
  IconBug,
  IconBulb,
  IconChartBar,
  IconCode,
  IconDatabase,
  IconDeviceMobile,
  IconFlag,
  IconFolder,
  IconRocket,
  IconShield,
  IconSquareRounded,
  IconStar,
  IconTarget,
  IconTool,
  IconUsers,
  IconWorld,
} from '@tabler/icons-react';
import type { ProjectIcon as ProjectIconName, SyncRow } from '@thrustq/shared';
import { cx } from '../lib/cx';
import { Icon } from './icon';

/** The icons a project can carry (`projectIconSchema`), each with the name the icon picker says. */
export const projectIcons: Record<ProjectIconName, { icon: typeof IconFolder; name: string }> = {
  folder: { icon: IconFolder, name: 'Folder' },
  rocket: { icon: IconRocket, name: 'Rocket' },
  target: { icon: IconTarget, name: 'Target' },
  flag: { icon: IconFlag, name: 'Flag' },
  star: { icon: IconStar, name: 'Star' },
  bolt: { icon: IconBolt, name: 'Bolt' },
  bulb: { icon: IconBulb, name: 'Bulb' },
  bug: { icon: IconBug, name: 'Bug' },
  code: { icon: IconCode, name: 'Code' },
  database: { icon: IconDatabase, name: 'Database' },
  globe: { icon: IconWorld, name: 'Globe' },
  'device-mobile': { icon: IconDeviceMobile, name: 'Phone' },
  shield: { icon: IconShield, name: 'Shield' },
  tool: { icon: IconTool, name: 'Tool' },
  'chart-bar': { icon: IconChartBar, name: 'Chart' },
  users: { icon: IconUsers, name: 'People' },
};

export const projectIconColors: Record<NonNullable<SyncRow<'project'>['color']>, string> = {
  red: 'text-label-red',
  blue: 'text-label-blue',
  purple: 'text-label-purple',
  orange: 'text-label-orange',
  green: 'text-label-green',
};

/** The project's icon component: the one chosen for it, else a rounded square. */
export function projectIconOf(project: Pick<SyncRow<'project'>, 'icon'>): typeof IconFolder {
  return (project.icon && projectIcons[project.icon as ProjectIconName]?.icon) || IconSquareRounded;
}

/** The project's icon in its color. Decorative: the project's name always goes with it. */
export function ProjectGlyph({
  project,
  className,
}: {
  project: Pick<SyncRow<'project'>, 'icon' | 'color'>;
  className?: string;
}) {
  return (
    <Icon
      as={projectIconOf(project)}
      className={cx('shrink-0', project.color ? projectIconColors[project.color] : 'text-text-tertiary', className)}
    />
  );
}

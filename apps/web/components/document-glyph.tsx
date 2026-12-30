import { IconFileText } from '@tabler/icons-react';
import type { ProjectIcon, SyncRow } from '@thrustq/shared';
import { cx } from '../lib/cx';
import { Icon, type IconSize } from './icon';
import { projectIconColors, projectIcons } from './project-icon';

type Look = Pick<SyncRow<'document'>, 'icon' | 'color'>;

/** The document's icon component: the one chosen for it (#710), else a page. */
export function documentIconOf({ icon }: Pick<Look, 'icon'>): typeof IconFileText {
  return (icon && projectIcons[icon as ProjectIcon]?.icon) || IconFileText;
}

/** The document's icon in its color. Decorative: the document's title always goes with it. */
export function DocumentGlyph({ document, className, size }: { document: Look; className?: string; size?: IconSize }) {
  return (
    <Icon
      as={documentIconOf(document)}
      size={size}
      className={cx('shrink-0', document.color ? projectIconColors[document.color] : 'text-text-tertiary', className)}
    />
  );
}

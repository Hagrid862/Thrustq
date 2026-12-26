import type { Icon as TablerIcon } from '@tabler/icons-react';
import type { ReactNode } from 'react';
import { cx } from '../lib/cx';
import { Icon } from './icon';
import { sectionHeading } from './section-heading';

/** The first line of an integration’s card: its mark and name, and whether it is connected. */
export function IntegrationHeading({ icon, name, status }: { icon: TablerIcon; name: string; status?: ReactNode }) {
  return (
    <div className="flex w-full items-center gap-8">
      <Icon as={icon} size={20} className="shrink-0 text-text-secondary" />
      <h2 className={cx(sectionHeading, 'min-w-0 flex-1 truncate')}>{name}</h2>
      {status && (
        <span className="shrink-0 rounded-full bg-surface-chip px-8 py-2 text-small text-text-secondary">{status}</span>
      )}
    </div>
  );
}

export const integrationCard = 'rounded-12 border border-transparent bg-surface-raised p-16 shadow-card';

import type { Icon as TablerIcon } from '@tabler/icons-react';
import type { ReactNode } from 'react';
import { Icon } from './icon';

/** The first line of an integration’s card: its mark and name, and whether it is connected. */
export function IntegrationHeading({ icon, name, status }: { icon: TablerIcon; name: string; status?: ReactNode }) {
  return (
    <div className="flex w-full items-center gap-8">
      <Icon as={icon} size={20} className="shrink-0 text-text-secondary" />
      <h2 className="m-0 min-w-0 flex-1 truncate text-section text-text-primary">{name}</h2>
      {status && (
        <span className="shrink-0 rounded-full bg-surface-chip px-8 py-2 text-small text-text-secondary">{status}</span>
      )}
    </div>
  );
}

export const integrationCard = 'rounded-12 border border-transparent bg-surface-raised p-16 shadow-card';

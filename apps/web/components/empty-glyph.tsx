import type { Icon as TablerIcon } from '@tabler/icons-react';
import { Icon } from './icon';

/** The glyph on its chip-filled tile, over the sentence of an empty or error page. */
export function EmptyGlyph({ icon }: { icon: TablerIcon }) {
  return (
    <span
      aria-hidden
      className="flex size-48 items-center justify-center rounded-12 bg-surface-chip text-text-secondary"
    >
      <Icon as={icon} size={20} />
    </span>
  );
}

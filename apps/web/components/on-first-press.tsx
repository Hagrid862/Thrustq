'use client';

import type { Icon as TablerIcon } from '@tabler/icons-react';
import { type ReactElement, type ReactNode, useEffect, useRef, useState } from 'react';
import { IconButton } from './icon-button';

type Props = {
  icon: TablerIcon;
  label: string;
  /** What the button opens. */
  popup: 'menu' | 'dialog';
  /** The menu or popover around the button it is given. */
  children: (trigger: ReactElement) => ReactNode;
};

/**
 * A small icon button that becomes the trigger of a menu or a popover when it is first pressed. Those are among the
 * costliest things to draw, and a thread has one of each on thousands of rows (#610). Until then it is only the button,
 * with the browser's own tooltip. The first press draws the real one and opens it, so focus goes in and comes back as
 * it always does.
 */
export function OnFirstPress({ icon, label, popup, children }: Props) {
  const [pressed, setPressed] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!pressed) return;
    trigger.current?.focus();
    trigger.current?.click();
  }, [pressed]);

  if (pressed) return children(<IconButton ref={trigger} icon={icon} label={label} size="small" />);
  return (
    <IconButton
      plain
      icon={icon}
      label={label}
      size="small"
      aria-haspopup={popup}
      aria-expanded={false}
      onClick={() => setPressed(true)}
    />
  );
}

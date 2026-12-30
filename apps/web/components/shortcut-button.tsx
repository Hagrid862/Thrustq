'use client';

import type { ComponentPropsWithRef } from 'react';
import type { ShortcutId } from '../lib/shortcuts/definitions';
import { useAriaKeyShortcuts } from '../lib/shortcuts/hooks';

type Props = ComponentPropsWithRef<'button'> & { shortcut: ShortcutId };

/**
 * A `<button>` that says its shortcut in `aria-keyshortcuts`, and stops saying it when the person turns single-key
 * shortcuts off. A client component of its own, because `Button` and `IconButton` are also drawn by server components.
 */
export function ShortcutButton({ shortcut, 'aria-keyshortcuts': keyShortcuts, ...rest }: Props) {
  const own = useAriaKeyShortcuts(shortcut);
  return <button type="button" {...rest} aria-keyshortcuts={keyShortcuts ?? own} />;
}

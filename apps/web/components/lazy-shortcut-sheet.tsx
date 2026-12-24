'use client';

import type { ComponentProps } from 'react';
import type { ShortcutSheet } from './shortcut-sheet';
import { lazyDialog, useLazyDialog } from './use-lazy-dialog';

const sheet = lazyDialog(() => import('./shortcut-sheet').then((module) => module.ShortcutSheet), {
  failed: 'Couldn’t open the keyboard shortcuts. Try again.',
  ahead: true,
});

/** `ShortcutSheet` (`?`), fetched right after its opener is drawn, so it is there offline too (#774). */
export function LazyShortcutSheet(props: ComponentProps<typeof ShortcutSheet>) {
  const Loaded = useLazyDialog(sheet, props.open, props.onOpenChange);
  return Loaded ? <Loaded {...props} /> : null;
}

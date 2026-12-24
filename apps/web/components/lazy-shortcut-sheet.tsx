'use client';

import type { ComponentProps } from 'react';
import type { ShortcutSheet } from './shortcut-sheet';
import { useLazy } from './use-lazy';

const load = () => import('./shortcut-sheet').then((module) => module.ShortcutSheet);

/** `ShortcutSheet`, out of a first load (`useLazy`). Opening it tries a failed fetch again. */
export function LazyShortcutSheet(props: ComponentProps<typeof ShortcutSheet>) {
  const Sheet = useLazy(load, props.open);
  return Sheet ? <Sheet {...props} /> : null;
}

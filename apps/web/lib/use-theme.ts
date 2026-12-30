'use client';

import { useSyncExternalStore } from 'react';
import { readThemeChoice, subscribeToTheme, type ThemeChoice } from './theme';

/** The chosen theme. The server renders pickers closed, so its `system` is never seen. */
export function useThemeChoice(): ThemeChoice {
  return useSyncExternalStore(subscribeToTheme, readThemeChoice, () => 'system');
}

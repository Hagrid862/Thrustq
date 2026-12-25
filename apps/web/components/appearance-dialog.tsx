'use client';

import { Dialog } from '@base-ui/react/dialog';
import { IconDeviceDesktop, IconMoon, IconSun } from '@tabler/icons-react';
import type { RefObject } from 'react';
import { cx } from '../lib/cx';
import { setThemeChoice, type ThemeChoice, themeNames } from '../lib/theme';
import { useThemeChoice } from '../lib/use-theme';
import { Button } from './button';
import { levelThree, modalMotion, scrimClass } from './overlay';
import { SegmentedControl, type SegmentedOption } from './segmented-control';

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Where focus goes on close: the menu that opened this is gone by then. */
  returnFocus?: RefObject<HTMLElement | null>;
};

const icons = { system: IconDeviceDesktop, light: IconSun, dark: IconMoon };

export const themeIcons = icons;

const options: readonly SegmentedOption<ThemeChoice>[] = (['system', 'light', 'dark'] as const).map((value) => ({
  value,
  label: themeNames[value],
  icon: icons[value],
}));

/** "Theme" from the workspace menu (#699): light, dark or the system's, applied at once and kept in this browser. */
export function AppearanceDialog({ open, onOpenChange, returnFocus }: Props) {
  const choice = useThemeChoice();
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        {/* Also over a sheet it opens from (the phone sidebar): without its own scrim the two have one fill. */}
        <Dialog.Backdrop forceRender className={scrimClass} />
        <Dialog.Popup
          aria-modal="true"
          finalFocus={returnFocus}
          className={cx(
            levelThree,
            modalMotion,
            'fixed top-1/2 left-1/2 z-50 w-400 max-w-[calc(100vw-var(--space-16))] -translate-1/2 rounded-12 p-16',
            'max-h-[calc(100dvh-var(--space-16))] overflow-y-auto',
          )}
        >
          <Dialog.Title className="text-section text-text-primary">Theme</Dialog.Title>
          <Dialog.Description className="mt-8 text-reading text-text-secondary">
            System follows this device. Saved in this browser.
          </Dialog.Description>
          <SegmentedControl
            label="Theme"
            className="mt-16"
            options={options}
            value={choice}
            onValueChange={setThemeChoice}
          />
          <div className="mt-16 flex justify-end">
            <Button onClick={() => onOpenChange(false)}>Done</Button>
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

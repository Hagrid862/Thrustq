'use client';

import { IconDeviceDesktop, IconMoon, IconSun } from '@tabler/icons-react';
import { setThemeChoice, type ThemeChoice, themeNames } from '../lib/theme';
import { useThemeChoice } from '../lib/use-theme';
import { SegmentedControl, type SegmentedOption } from './segmented-control';
import { SettingsPageColumn } from './settings-page';
import { SettingRow, SettingsSection } from './settings-section';
import { ShellContent } from './shell-content';
import { ShellHeader } from './shell-header';

export const themeIcons = { system: IconDeviceDesktop, light: IconSun, dark: IconMoon };

const options: readonly SegmentedOption<ThemeChoice>[] = (['system', 'light', 'dark'] as const).map((value) => ({
  value,
  label: themeNames[value],
  icon: themeIcons[value],
}));

/** "Appearance" of the settings (#699): light, dark or the system's, applied at once and kept in this browser. */
export function AppearancePage() {
  const choice = useThemeChoice();
  return (
    <>
      <ShellHeader title="Appearance" />
      <ShellContent>
        <SettingsPageColumn>
          <SettingsSection title="Theme" headingId="theme-heading">
            <SettingRow name="Colors" hint="System follows this device. Saved in this browser.">
              <SegmentedControl label="Theme" options={options} value={choice} onValueChange={setThemeChoice} />
            </SettingRow>
          </SettingsSection>
        </SettingsPageColumn>
      </ShellContent>
    </>
  );
}

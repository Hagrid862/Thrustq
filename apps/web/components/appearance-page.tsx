'use client';

import { Radio, RadioGroup } from '@lurtia/lurt';
import { IconDeviceDesktop, IconMoon, IconSun } from '@tabler/icons-react';
import { cx } from '../lib/cx';
import { setThemeChoice, type ThemeChoice, themeNames } from '../lib/theme';
import { useThemeChoice } from '../lib/use-theme';
import { SettingsPageColumn } from './settings-page';
import { SettingsSection } from './settings-section';
import { ShellContent } from './shell-content';
import { ShellHeader } from './shell-header';

export const themeIcons = { system: IconDeviceDesktop, light: IconSun, dark: IconMoon };

/** The colors of the drawings: those of the two themes, whichever one is on. */
const drawn = {
  light: { page: '#ECEEF2', card: '#FFFFFF', line: '#D5D9E0', accent: '#0B7461' },
  dark: { page: '#0E0F11', card: '#1B1D20', line: '#3A3E44', accent: '#2FB79B' },
};

/** The app in small, in a theme's colors. */
function Drawing({ theme, className }: { theme: keyof typeof drawn; className?: string }) {
  const { page, card, line, accent } = drawn[theme];
  const bar = (width: string, color = line) => (
    <span className="h-1.5 rounded-full" style={{ width, backgroundColor: color }} />
  );
  return (
    <span aria-hidden className={cx('absolute inset-0 flex gap-3 p-3', className)} style={{ backgroundColor: page }}>
      <span className="flex w-1/4 flex-col gap-2.5 pt-2">
        {bar('70%', accent)}
        {bar('90%')}
        {bar('60%')}
        {bar('80%')}
      </span>
      <span className="flex flex-1 flex-col gap-2.5 rounded-md p-3" style={{ backgroundColor: card }}>
        {bar('35%', accent)}
        {bar('85%')}
        {bar('70%')}
        {bar('78%')}
      </span>
    </span>
  );
}

/** "Appearance" of the settings (#699): light, dark or the system's, applied at once and kept in this browser. */
export function AppearancePage() {
  const choice = useThemeChoice();
  return (
    <>
      <ShellHeader title="Appearance" />
      <ShellContent>
        <SettingsPageColumn>
          <SettingsSection
            title="Theme"
            headingId="theme-heading"
            description="System follows this device. Saved in this browser."
          >
            <RadioGroup<ThemeChoice>
              aria-labelledby="theme-heading"
              value={choice}
              onValueChange={setThemeChoice}
              className="grid grid-cols-1 gap-3 @min-[40rem]:grid-cols-3"
            >
              {(['system', 'light', 'dark'] as const).map((value) => (
                // biome-ignore lint/a11y/noLabelWithoutControl: the radio is in it.
                <label
                  key={value}
                  className="flex cursor-pointer flex-col gap-3 rounded-md bg-surface-panel p-3 motion-state hover:shadow-soft-2 has-data-checked:shadow-[inset_0_0_0_2px_var(--lurt-accent)]"
                >
                  <span className="relative block aspect-[2/1] max-h-60 w-full overflow-hidden rounded-sm">
                    <Drawing theme={value === 'dark' ? 'dark' : 'light'} />
                    {value === 'system' && <Drawing theme="dark" className="[clip-path:inset(0_0_0_50%)]" />}
                  </span>
                  <span className="flex items-center gap-2 text-body-medium text-text-primary">
                    <Radio value={value} aria-label={themeNames[value]} />
                    {themeNames[value]}
                  </span>
                </label>
              ))}
            </RadioGroup>
          </SettingsSection>
        </SettingsPageColumn>
      </ShellContent>
    </>
  );
}

import { IconDeviceDesktop, IconMoon, IconSun, IconSunMoon } from '@tabler/icons-react';
import type { Command } from '../lib/command-menu/commands';
import { setThemeChoice, type ThemeChoice, themeChoices, themeNames } from '../lib/theme';
import { Icon } from './icon';

/** The icon of each theme, here and in the workspace menu's "Theme". */
export const themeIcons = { system: IconDeviceDesktop, light: IconSun, dark: IconMoon };

/** "Change theme…" in the command menu (#699): the same three choices as the workspace menu's submenu. */
export function themeCommand(current: () => ThemeChoice): Command {
  return {
    id: 'change-theme',
    title: 'Change theme…',
    group: 'actions',
    icon: IconSunMoon,
    keywords: ['appearance', 'dark', 'light', 'mode'],
    opensStep: true,
    run: () => {
      const chosen = current();
      return {
        title: 'Change theme',
        placeholder: 'Choose a theme…',
        commands: themeChoices.map((choice) => ({
          id: `change-theme:${choice}`,
          title: themeNames[choice],
          group: 'theme',
          leading: (
            <span aria-hidden>
              <Icon as={themeIcons[choice]} />
            </span>
          ),
          description: choice === chosen ? 'Current' : undefined,
          run: (menu) => {
            menu.close();
            setThemeChoice(choice);
          },
        })),
      };
    },
  };
}

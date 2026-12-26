'use client';

import { useId, useState } from 'react';
import { cx } from '../lib/cx';
import { useSingleKeyShortcuts } from '../lib/shortcuts/hooks';
import { setSingleKeyShortcuts } from '../lib/shortcuts/preference';
import { setThemeChoice, themeChoices, themeNames } from '../lib/theme';
import { useThemeChoice } from '../lib/use-theme';
import { Button } from './button';
import { GitBranchPreferences } from './git-branch-preferences';
import { SegmentedControl } from './segmented-control';
import { SettingsLayout, settingsSection } from './settings-layout';
import { ShellContent } from './shell-content';
import { ShellHeader } from './shell-header';
import { ShortcutSheet } from './shortcut-sheet';
import { themeIcons } from './theme-command';
import { Toggle } from './toggle';

const TITLE = 'Preferences';

/**
 * The "Preferences" page (no Figma frame: built from `docs/design` with the settings pages): how the app looks and
 * answers the keyboard in this browser. Nothing here is sent to the server, so it needs no connection and no role.
 */
export function PreferencesPage() {
  return (
    <>
      <ShellHeader title={TITLE} />
      <ShellContent>
        <SettingsLayout>
          <p className="m-0 max-w-560 text-reading text-text-secondary">
            These apply in this browser only, to every workspace you open in it.
          </p>
          <Theme />
          <Keyboard />
          <GitBranchPreferences />
        </SettingsLayout>
      </ShellContent>
    </>
  );
}

function Theme() {
  const theme = useThemeChoice();
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} className={cx(settingsSection, 'items-start')}>
      <div className="flex flex-col gap-8">
        <h2 id={headingId} className="m-0 text-section text-text-primary">
          Theme
        </h2>
        <p className="m-0 text-body text-text-secondary">System follows your device’s light or dark setting.</p>
      </div>
      <SegmentedControl
        label="Theme"
        options={themeChoices.map((choice) => ({ value: choice, label: themeNames[choice], icon: themeIcons[choice] }))}
        value={theme}
        onValueChange={setThemeChoice}
      />
    </section>
  );
}

function Keyboard() {
  const singleKeys = useSingleKeyShortcuts();
  const [sheet, setSheet] = useState(false);
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} className={cx(settingsSection, 'items-start')}>
      <h2 id={headingId} className="m-0 text-section text-text-primary">
        Keyboard shortcuts
      </h2>
      <Toggle
        label="Single-key shortcuts"
        description="Letters and symbols pressed on their own, like C, J or S. Shortcuts with ⌘ or Ctrl, the arrows, Enter and Esc always work."
        checked={singleKeys}
        onChange={(event) => setSingleKeyShortcuts(event.currentTarget.checked)}
      />
      <Button variant="secondary" aria-haspopup="dialog" onClick={() => setSheet(true)}>
        Show all shortcuts
      </Button>
      <ShortcutSheet open={sheet} onOpenChange={setSheet} />
    </section>
  );
}

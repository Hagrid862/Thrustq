'use client';

import { useId, useState } from 'react';
import { shortcutSheet } from '../lib/shortcuts/sheet';
import { Fold } from './appear';
import { SettingsPageColumn } from './settings-page';
import { SettingsSection } from './settings-section';
import { ShellContent } from './shell-content';
import { ShellHeader } from './shell-header';
import { ShortcutKeys, SingleKeyToggle } from './shortcut-sheet';
import { TextInput } from './text-input';

const everything = shortcutSheet('');

/**
 * "Keyboard shortcuts" of the settings: what the sheet has (`?`, `ShortcutSheet`), as a page. A tile for each part of the
 * app, narrowed by typing: rows and tiles that don't match fold away.
 */
export function KeyboardPage() {
  const [query, setQuery] = useState('');
  const headingId = useId();
  const found = shortcutSheet(query);
  const shown = new Set(found.flatMap((section) => section.rows.map((row) => row.id)));
  return (
    <>
      <ShellHeader title="Keyboard shortcuts" />
      <ShellContent>
        <SettingsPageColumn>
          <SettingsSection title="Typing" headingId={`${headingId}-typing`}>
            <SingleKeyToggle />
          </SettingsSection>
          <div className="max-w-120 py-1 max-md:max-w-none">
            <TextInput
              type="search"
              aria-label="Search shortcuts"
              placeholder="Search shortcuts…"
              value={query}
              autoComplete="off"
              spellCheck={false}
              onChange={(event) => setQuery(event.currentTarget.value)}
            />
          </div>
          <div className="@min-[60rem]:columns-2 @min-[60rem]:gap-2 @min-[100rem]:columns-3">
            {everything.map((section, index) => (
              <div key={section.title} className="break-inside-avoid">
                <Fold className="pb-2">
                  {section.rows.some((row) => shown.has(row.id)) && (
                    <SettingsSection title={section.title} headingId={`${headingId}-${index}`}>
                      <ul aria-labelledby={`${headingId}-${index}`} className="m-0 flex list-none flex-col p-0">
                        {section.rows.map((row) => (
                          <li key={row.id}>
                            <Fold>
                              {shown.has(row.id) && (
                                <div className="flex min-h-8 items-center justify-between gap-4 py-0.5">
                                  <span className="min-w-0 text-body text-text-primary">{row.label}</span>
                                  <ShortcutKeys row={row} />
                                </div>
                              )}
                            </Fold>
                          </li>
                        ))}
                      </ul>
                    </SettingsSection>
                  )}
                </Fold>
              </div>
            ))}
            <Fold>
              {found.length === 0 && (
                <p role="status" className="m-0 px-4 py-2 text-body text-text-tertiary">
                  No shortcuts found
                </p>
              )}
            </Fold>
          </div>
        </SettingsPageColumn>
      </ShellContent>
    </>
  );
}

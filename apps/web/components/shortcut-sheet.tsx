'use client';

import { Dialog } from '@base-ui/react/dialog';
import { IconSearchOff } from '@tabler/icons-react';
import { type RefObject, useId, useRef, useState } from 'react';
import { cx } from '../lib/cx';
import { useIsApplePlatform, useSingleKeyShortcuts } from '../lib/shortcuts/hooks';
import { formatChord, speakChord } from '../lib/shortcuts/keys';
import { setSingleKeyShortcuts } from '../lib/shortcuts/preference';
import { type SheetRow, shortcutSheet } from '../lib/shortcuts/sheet';
import { Button } from './button';
import { EmptyBody } from './empty-state';
import { Kbd } from './kbd';
import { levelThree, modalMotion, scrimClass } from './overlay';
import { TextInput } from './text-input';
import { Toggle } from './toggle';

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Where focus goes on close: the menu that opened this is gone by then. */
  returnFocus?: RefObject<HTMLElement | null>;
};

/** The keys of one row: each alternative (`J`, `↓`), or the two of a sequence (`G` then `I`). */
function Keys({ row }: { row: SheetRow }) {
  const apple = useIsApplePlatform();
  const keys = row.after ? [row.after, row.keys[0]] : row.keys;
  return (
    <span className="flex shrink-0 items-center gap-4">
      {keys.map((chord, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: the keys of one shortcut, which never reorder.
        <span key={index} className="flex items-center gap-4">
          {index > 0 && <span className="text-small text-text-tertiary">{row.after ? 'then' : 'or'}</span>}
          <Kbd>
            <span aria-hidden>{formatChord(chord, apple)}</span>
            <span className="sr-only">{speakChord(chord, apple)}</span>
          </Kbd>
        </span>
      ))}
    </span>
  );
}

/**
 * The shortcut sheet (`?`, "Keyboard shortcuts" in the workspace menu and the command menu, #699): every shortcut of
 * the table, narrowed by typing, and the switch for the single-key ones (WCAG 2.1.4), on unless turned off. The switch
 * applies at once and is kept in this browser (`lib/shortcuts/preference.ts`).
 */
export function ShortcutSheet({ open, onOpenChange, returnFocus }: Props) {
  const enabled = useSingleKeyShortcuts();
  const [query, setQuery] = useState('');
  const search = useRef<HTMLInputElement>(null);
  const headingId = useId();
  const sections = shortcutSheet(query);
  return (
    <Dialog.Root
      open={open}
      onOpenChange={onOpenChange}
      onOpenChangeComplete={(next) => {
        if (!next) setQuery('');
      }}
    >
      <Dialog.Portal>
        {/* Also over a sheet it opens from (the phone sidebar): without its own scrim the two have one fill. */}
        <Dialog.Backdrop forceRender className={scrimClass} />
        <Dialog.Popup
          aria-modal="true"
          initialFocus={search}
          finalFocus={returnFocus}
          className={cx(
            levelThree,
            modalMotion,
            'fixed top-1/2 left-1/2 z-50 flex max-h-[min(640px,calc(100dvh-var(--space-16)))] w-560 max-w-[calc(100vw-var(--space-16))] -translate-1/2 flex-col rounded-12',
          )}
        >
          <div className="flex shrink-0 flex-col gap-12 px-16 pt-16 pb-12">
            <Dialog.Title className="text-section text-text-primary">Keyboard shortcuts</Dialog.Title>
            <TextInput
              ref={search}
              aria-label="Search shortcuts"
              placeholder="Search shortcuts…"
              value={query}
              autoComplete="off"
              spellCheck={false}
              onChange={(event) => setQuery(event.currentTarget.value)}
            />
          </div>
          {/* A scrolling box of plain text needs the keyboard too. */}
          {/* biome-ignore lint/a11y/noNoninteractiveTabindex: see above. */}
          <section aria-label="Shortcuts" tabIndex={0} className="min-h-0 flex-1 overflow-y-auto px-16 pb-8">
            {sections.map((section, index) => (
              <div key={section.title} className="pb-12">
                <h3 id={`${headingId}-${index}`} className="pt-8 pb-8 text-body-medium text-text-primary">
                  {section.title}
                </h3>
                <ul aria-labelledby={`${headingId}-${index}`}>
                  {section.rows.map((row) => (
                    <li key={row.id} className="flex min-h-32 items-center justify-between gap-16 py-4">
                      <span className="min-w-0 text-body text-text-secondary">{row.label}</span>
                      <Keys row={row} />
                    </li>
                  ))}
                </ul>
              </div>
            ))}
            {sections.length === 0 && (
              <EmptyBody icon={IconSearchOff} sentence="No shortcuts found" className="py-32" />
            )}
          </section>
          <div className="flex shrink-0 flex-col gap-16 px-16 pt-16 pb-16">
            <Toggle
              label="Single-key shortcuts"
              description="Letters and symbols pressed on their own, like C, J or S. Shortcuts with ⌘ or Ctrl, the arrows, Enter and Esc always work. Saved in this browser."
              checked={enabled}
              onChange={(event) => setSingleKeyShortcuts(event.currentTarget.checked)}
            />
            <div className="flex justify-end">
              <Button onClick={() => onOpenChange(false)}>Done</Button>
            </div>
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

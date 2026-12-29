'use client';

import { IconListSearch, IconX } from '@tabler/icons-react';
import { useEffect, useMemo, useRef } from 'react';
import type { CommandSource } from '../lib/command-menu/commands';
import { cx } from '../lib/cx';
import { useFindInView } from '../lib/list/find-in-view';
import { useEscape, useShortcut } from '../lib/shortcuts/hooks';
import { Appear } from './appear';
import { useRegisterCommands } from './command-menu-provider';
import { IconButton } from './icon-button';
import { overlaySurface } from './overlay';
import { TextInput } from './text-input';

/**
 * The "Find in view" bar of a list or a board (#706), floating at the top right of the page. `⌘F` / `Ctrl+F` opens it;
 * pressed again in its field it reaches the browser's own find. `Esc` closes it, `Enter` leaves the field so the list's
 * keys work on what was found. The command menu lists it too, for a touch screen.
 */
export function FindBar() {
  const find = useFindInView();
  const input = useRef<HTMLInputElement>(null);
  const show = find?.available ? find.show : undefined;

  useShortcut('find-in-view', () => show?.(), { enabled: show !== undefined });
  useEscape(() => find?.close(), { enabled: find?.open === true });

  const source = useMemo<CommandSource | null>(
    () =>
      show
        ? {
            id: 'find-in-view',
            commands: [
              {
                id: 'find-in-view',
                title: 'Find in view',
                group: 'actions',
                icon: IconListSearch,
                shortcut: 'find-in-view',
                keywords: ['search', 'narrow'],
                run: (menu) => {
                  // As for "Filter…": the menu gives focus back after `afterClose`, so wait a frame.
                  menu.afterClose(() => requestAnimationFrame(show));
                  menu.close();
                },
              },
            ],
          }
        : null,
    [show],
  );
  useRegisterCommands(source);

  const request = find?.focusRequest ?? 0;
  useEffect(() => {
    if (request === 0) return;
    input.current?.focus();
    input.current?.select();
  }, [request]);

  const count = find?.count ?? null;
  const said = count === null ? '' : count === 0 ? 'No matches' : count === 1 ? '1 match' : `${count} matches`;
  return (
    <Appear>
      {find?.open && (
        <search
          data-find-bar
          aria-label="Find in view"
          className={cx(
            overlaySurface,
            'absolute top-20 right-4 z-20 flex w-80 max-w-[calc(100%-var(--space-24))] motion-from-top items-center gap-2 p-2',
            // The peek panel takes the top right corner: the bar stands beside it, or over it where there is no room.
            'group-has-[[data-peek]]/find:fixed group-has-[[data-peek]]/find:z-modal group-has-[[data-peek]]/find:right-[max(12px,min(504px,calc(100vw-332px)))]',
          )}
        >
          <TextInput
            ref={input}
            type="search"
            aria-label="Find in view"
            placeholder="Find in view…"
            className="min-w-0 flex-1"
            value={find.text}
            onChange={(event) => find.setText(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                event.preventDefault();
                find.close();
              }
              if (event.key === 'Enter') input.current?.blur();
            }}
          />
          <span role="status" className="shrink-0 text-small text-text-tertiary tabular-nums">
            {said}
          </span>
          <IconButton icon={IconX} label="Close find" className="max-md:size-11" onClick={find.close} />
        </search>
      )}
    </Appear>
  );
}

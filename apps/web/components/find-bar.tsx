'use client';

import { IconListSearch, IconX } from '@tabler/icons-react';
import { useEffect, useMemo, useRef } from 'react';
import type { CommandSource } from '../lib/command-menu/commands';
import { cx } from '../lib/cx';
import { useFindInView } from '../lib/list/find-in-view';
import { useEscape, useShortcut } from '../lib/shortcuts/hooks';
import { useRegisterCommands } from './command-menu-provider';
import { IconButton } from './icon-button';
import { levelThree } from './overlay';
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

  if (!find?.open) return null;
  const { text, setText, close, count } = find;
  const said = count === null ? '' : count === 0 ? 'No matches' : count === 1 ? '1 match' : `${count} matches`;
  return (
    <search
      data-find-bar
      aria-label="Find in view"
      className={cx(
        levelThree,
        'absolute top-64 right-12 z-20 flex w-320 max-w-[calc(100%-var(--space-24))] items-center gap-8 rounded-12 p-8',
        // A phone has no room beside the toolbar: the bar takes the whole width under the header.
        'max-md:top-52 max-md:right-8 max-md:left-8 max-md:w-auto max-md:max-w-none',
        // The peek panel takes the top right corner: the bar stands beside it, or over it where there is no room.
        'group-has-[[data-peek]]/find:fixed group-has-[[data-peek]]/find:z-50 group-has-[[data-peek]]/find:top-72 group-has-[[data-peek]]/find:right-[max(12px,min(500px,calc(100vw-332px)))]',
      )}
    >
      <TextInput
        ref={input}
        type="search"
        aria-label="Find in view"
        placeholder="Find in view…"
        className="min-w-0 flex-1"
        value={text}
        onChange={(event) => setText(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.preventDefault();
            close();
          }
          if (event.key === 'Enter') input.current?.blur();
        }}
      />
      <span role="status" className="shrink-0 text-small text-text-tertiary tabular-nums empty:-mr-8">
        {said}
      </span>
      <IconButton icon={IconX} label="Close find" className="max-md:size-44" onClick={close} />
    </search>
  );
}

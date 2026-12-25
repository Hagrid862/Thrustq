'use client';

import {
  IconChevronDown,
  IconChevronUp,
  IconDots,
  IconFilter2,
  IconInbox,
  IconRefresh,
  IconStarOff,
} from '@tabler/icons-react';
import { usePathname } from 'next/navigation';
import { useId, useRef, useState } from 'react';
import type { FavoriteEntry } from '../lib/favorite/select';
import { useFavoriteActions, useFavorites } from '../lib/favorite/use-favorites';
import { restoreLostFocus } from '../lib/focus';
import { documentIconOf } from './document-glyph';
import { IconButton } from './icon-button';
import { DropdownMenu, type MenuItems } from './menu';
import { projectIconColors, projectIconOf } from './project-icon';
import { SidebarItem } from './sidebar-item';
import { StatusIcon } from './status-icon';

const icons = { view: IconFilter2, cycle: IconRefresh };

/** A row's icon: a project's own, as in "Your teams"; an issue has its status instead. */
function iconOf({ kind, triage, look }: FavoriteEntry) {
  if (kind === 'issue') return undefined;
  if (kind === 'document') return documentIconOf({ icon: look?.icon ?? null });
  if (kind === 'initiative') return projectIconOf({ icon: look?.icon ?? null });
  if (kind !== 'project') return icons[kind];
  return triage && !look?.icon ? IconInbox : projectIconOf({ icon: look?.icon ?? null });
}

/**
 * "Favorites" in the sidebar (#699), in the person's order; hidden while there is none. A row's menu moves it up or
 * down and takes it out; dragging a row onto another moves it there.
 */
export function FavoritesSection({ workspace }: { workspace: string }) {
  const pathname = usePathname();
  const heading = useId();
  const favorites = useFavorites(workspace);
  const { canEdit, move, remove } = useFavoriteActions();
  const [dragged, setDragged] = useState<string | null>(null);
  const list = useRef<HTMLUListElement>(null);
  if (favorites.length === 0) return null;

  /** Takes a row out from its menu: focus, which leaves with it, goes to the row that takes its place. */
  const takeOut = (entry: FavoriteEntry, index: number) => {
    remove(entry.kind, entry.targetId);
    restoreLostFocus(() => {
      const links = list.current?.querySelectorAll<HTMLElement>('a');
      (links?.[index] ?? links?.[index - 1])?.focus();
    });
  };

  /** Puts the favorite at `from` where the one at `to` is, pushing that one towards where it came from. */
  const moveTo = (from: number, to: number) => {
    const entry = favorites[from];
    if (!entry || from === to || !favorites[to]) return;
    const before = from < to ? favorites[to + 1] : favorites[to];
    move(entry.kind, entry.targetId, before?.targetId ?? null);
  };

  const menuOf = (entry: FavoriteEntry, index: number): MenuItems => [
    {
      id: 'up',
      label: 'Move up',
      icon: IconChevronUp,
      disabled: index === 0,
      onSelect: () => moveTo(index, index - 1),
    },
    {
      id: 'down',
      label: 'Move down',
      icon: IconChevronDown,
      disabled: index === favorites.length - 1,
      onSelect: () => moveTo(index, index + 1),
    },
    {
      id: 'remove',
      label: 'Remove from favorites',
      icon: IconStarOff,
      onSelect: () => takeOut(entry, index),
    },
  ];

  return (
    <section aria-labelledby={heading} className="flex shrink-0 flex-col gap-2">
      <h2
        id={heading}
        className="flex h-sidebar-item items-center px-8 text-small-medium text-text-tertiary max-md:h-44"
      >
        Favorites
      </h2>
      <ul ref={list} className="flex flex-col gap-2">
        {favorites.map((entry, index) => (
          <li
            key={entry.targetId}
            draggable={canEdit}
            onDragStart={(event) => {
              event.dataTransfer.effectAllowed = 'move';
              setDragged(entry.targetId);
            }}
            onDragOver={(event) => {
              // Only another favorite may be dropped here: a dragged file or text keeps the browser's own answer.
              if (dragged) event.preventDefault();
            }}
            onDrop={(event) => {
              if (!dragged) return;
              event.preventDefault();
              moveTo(
                favorites.findIndex((favorite) => favorite.targetId === dragged),
                index,
              );
              setDragged(null);
            }}
            onDragEnd={() => setDragged(null)}
            className="group/row relative flex flex-col"
          >
            <SidebarItem
              icon={iconOf(entry)}
              iconClassName={entry.look?.color ? projectIconColors[entry.look.color] : undefined}
              leading={
                entry.status ? (
                  <span className="grid size-16 shrink-0 place-items-center">
                    <StatusIcon status={entry.status} name={entry.statusName} color={entry.statusColor} />
                  </span>
                ) : undefined
              }
              label={entry.label}
              href={entry.href}
              selected={pathname === entry.href}
              className={canEdit ? 'pr-32 max-md:pr-44' : undefined}
              trailing={
                entry.detail ? (
                  <span className="max-w-[40%] shrink-0 truncate text-small text-text-tertiary">
                    <span className="sr-only">, </span>
                    {entry.detail}
                  </span>
                ) : undefined
              }
            />
            {canEdit && (
              <span className="absolute top-1/2 right-4 -translate-y-1/2 max-md:right-0 md:opacity-0 md:has-[[data-popup-open]]:opacity-100 md:group-focus-within/row:opacity-100 md:group-hover/row:opacity-100">
                <DropdownMenu
                  label={`Favorite ${entry.label}`}
                  align="end"
                  items={menuOf(entry, index)}
                  trigger={
                    <IconButton
                      icon={IconDots}
                      label={`Options of the favorite ${entry.label}`}
                      size="small"
                      className="max-md:size-44"
                    />
                  }
                />
              </span>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

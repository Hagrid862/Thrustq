'use client';

import { IconDots, IconFileExport, IconPlus } from '@tabler/icons-react';
import type { SyncRow } from '@thrustq/shared';
import { useMemo, useRef } from 'react';
import type { CommandSource } from '../lib/command-menu/commands';
import { openViewDialog, type ViewSeed } from '../lib/saved-views/dialogs';
import { useRegisterCommands } from './command-menu-provider';
import { IconButton } from './icon-button';
import { DropdownMenu, type MenuItem, type MenuSection } from './menu';
import { useViewMenuItems } from './view-menu-items';

type Props = {
  workspace: string;
  view: SyncRow<'saved_view'>;
  userId: string;
  /** What is on screen: "Save as new view" keeps it. */
  seed: ViewSeed;
  /** "Export as CSV" (#712): what the view lists now, as a file. */
  onExport: () => void;
};

/** How the command menu names the items of the menu, away from the view's page header. */
const COMMAND_TITLES: Record<string, string> = {
  'save-as-new': 'Save as new view…',
  rename: 'Rename view…',
  duplicate: 'Duplicate view',
  link: 'Copy view link',
  share: 'Share view with team…',
  'stop-sharing': 'Stop sharing view…',
  delete: 'Delete view…',
};

/** Items that open a dialog wait for the command menu to give focus back; the others run at once. */
const OPENS_DIALOG = new Set(['save-as-new', 'rename', 'share', 'stop-sharing', 'delete']);

/**
 * The "⋯" menu of a saved view's header (F19 steps 3 and 4, P5): "Save as new view" keeps what is on screen under a new
 * name and leaves this view as it was, "Export as CSV" saves what it lists (#712); then rename, duplicate and copy the
 * link, then sharing (its creator), and "Delete view" last behind a divider. The star beside it pins the view. All of
 * them are in the command menu too while the page is open.
 */
export function SavedViewMenu({ workspace, view, userId, seed, onExport }: Props) {
  const button = useRef<HTMLButtonElement>(null);
  const { edit, sharing, danger } = useViewMenuItems(workspace, view, userId, button);
  const saveAs: MenuItem = {
    id: 'save-as-new',
    label: 'Save as new view',
    icon: IconPlus,
    onSelect: () => openViewDialog({ kind: 'create', seed: { ...seed, fromView: true } }, button.current),
  };
  const sections: MenuSection[] = [
    { id: 'new', items: [saveAs, { id: 'export', label: 'Export as CSV', icon: IconFileExport, onSelect: onExport }] },
    { id: 'edit', items: edit },
    { id: 'sharing', items: sharing },
    { id: 'danger', items: danger },
  ].filter((section) => section.items.length > 0);

  // The items are made anew on every render; the command source changes only when what they say does.
  const offered = [saveAs, ...edit, ...sharing, ...danger];
  const latest = useRef(offered);
  latest.current = offered;
  const ids = offered.map((item) => item.id).join(',');
  const source = useMemo<CommandSource>(
    () => ({
      id: 'saved-view',
      commands: ids.split(',').map((id) => {
        const item = () => latest.current.find((candidate) => candidate.id === id);
        return {
          id: `saved-view:${id}`,
          title: COMMAND_TITLES[id] ?? id,
          group: 'actions' as const,
          icon: item()?.icon,
          run: (menu) => {
            if (OPENS_DIALOG.has(id)) menu.afterClose(() => requestAnimationFrame(() => item()?.onSelect?.()));
            else item()?.onSelect?.();
            menu.close();
          },
        };
      }),
    }),
    [ids],
  );
  useRegisterCommands(source);

  return (
    <DropdownMenu
      label="View menu"
      align="end"
      items={sections}
      trigger={
        <IconButton ref={button} icon={IconDots} label="View menu" aria-haspopup="menu" className="max-md:size-11" />
      }
    />
  );
}

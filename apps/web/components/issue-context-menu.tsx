'use client';

import { IconArrowUpRight, IconExternalLink } from '@tabler/icons-react';
import {
  cloneElement,
  type ReactElement,
  type SyntheticEvent,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import type { Command, CommandRunContext } from '../lib/command-menu/commands';
import { issueOfItemKey, issuesOfItemKeys } from '../lib/display/groups';
import { issuesText } from '../lib/issue/bulk';
import { useBulkCommandSource } from './bulk-commands';
import { useIssueCommandSource } from './issue-commands';
import { ContextMenu, ContextMenuPopup, type MenuItem, type MenuSection } from './menu';

/**
 * The commands a row's menu lists, by their name in the command menu (`issue-actions:set-status`), one section each.
 * Parent and relation commands are left to the command menu and the issue page: their steps list every other issue.
 */
const SECTIONS = [
  {
    id: 'edit',
    names: [
      'set-status',
      'set-priority',
      'assign',
      'assign-to-me',
      'labels',
      'add-to-cycle',
      'remove-from-cycle',
      'move',
    ],
  },
  { id: 'follow', names: ['subscribe'] },
  { id: 'copy', names: ['copy-id', 'copy-link', 'copy-prompt'] },
] as const;

function toItem(command: Command, menu: CommandRunContext): MenuItem {
  const item = {
    id: command.id,
    label: command.title.replace(/…$/, ''),
    icon: command.icon,
    shortcut: command.shortcut,
  };
  if (command.disabledReason) {
    return {
      ...item,
      disabled: true,
      disabledReason: command.disabledReason,
      submenu: command.opensStep ? [] : undefined,
    };
  }
  if (!command.opensStep) return { ...item, onSelect: () => void command.run(menu) };
  // Running a command that opens a step only builds the step's rows; picking one of them is what changes something.
  const step = command.run(menu);
  return {
    ...item,
    submenu: (step ? step.commands : []).map((row) => ({
      id: row.id,
      label: row.title,
      leading: row.leading,
      checked: row.checked,
      onSelect: () => void row.run(menu),
    })),
  };
}

/** The sections of a row's or card's menu, built from the commands the command menu lists for the same issues. */
function sectionsOf(commands: readonly Command[], menu: CommandRunContext): MenuSection[] {
  const byName = new Map(commands.map((command) => [command.id.slice(command.id.indexOf(':') + 1), command]));
  return SECTIONS.map(({ id, names }) => ({
    id,
    items: names.flatMap((name) => {
      const command = byName.get(name);
      return command ? [toItem(command, menu)] : [];
    }),
  })).filter((section) => section.items.length > 0);
}

/** The commands of the menu's target, from the component that reads them to the popup that lists them. */
function createSlot() {
  let commands: readonly Command[] = [];
  const listeners = new Set<() => void>();
  return {
    get: () => commands,
    set: (next: readonly Command[]) => {
      commands = next;
      for (const listener of listeners) listener();
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}

type Slot = ReturnType<typeof createSlot>;

function usePublish(slot: Slot, commands: readonly Command[] | undefined) {
  useLayoutEffect(() => slot.set(commands ?? []), [slot, commands]);
}

function IssueTarget({ issueId, workspace, slot }: { issueId: string; workspace: string; slot: Slot }) {
  const { source, dialog } = useIssueCommandSource(issueId, workspace);
  usePublish(slot, source?.commands);
  return dialog;
}

function BulkTarget({ issueIds, slot }: { issueIds: readonly string[]; slot: Slot }) {
  const { source, dialog } = useBulkCommandSource(issueIds);
  usePublish(slot, source?.commands);
  return dialog;
}

type Target = { session: number; key: string; issueIds: readonly string[]; marked: boolean };

function TargetPopup({
  slot,
  target,
  elementOf,
  menu,
}: {
  slot: Slot;
  target: Target;
  elementOf: (key: string) => HTMLElement | undefined;
  menu: CommandRunContext;
}) {
  const commands = useSyncExternalStore(slot.subscribe, slot.get, slot.get);
  const link = () => elementOf(target.key)?.querySelector<HTMLAnchorElement>('a');
  const open: MenuSection = {
    id: 'open',
    items: [
      { id: 'open', label: 'Open', icon: IconArrowUpRight, onSelect: () => link()?.click() },
      {
        id: 'open-new-tab',
        label: 'Open in new tab',
        icon: IconExternalLink,
        onSelect: () => {
          const href = link()?.href;
          if (href) window.open(href, '_blank', 'noopener');
        },
      },
    ],
  };
  const sections = [...(target.marked ? [] : [open]), ...sectionsOf(commands, menu)];
  return (
    <ContextMenuPopup
      label={target.marked ? `Actions for ${issuesText(target.issueIds.length)}` : 'Issue actions'}
      // Marked issues that can't be changed (an archived project, sync stopped) have no command to list.
      items={
        sections.length > 0
          ? sections
          : [{ id: 'none', label: 'No actions available', disabled: true } satisfies MenuItem]
      }
      // Back to the row or card, wherever the change put it.
      finalFocus={() => elementOf(target.key) ?? true}
    />
  );
}

type CaptureProps = {
  onContextMenuCapture?: (event: SyntheticEvent<HTMLElement>) => void;
  onTouchStartCapture?: (event: SyntheticEvent<HTMLElement>) => void;
};

type Props = {
  /** The workspace slug of the address, for the copied link. */
  workspace: string;
  /** The list's or board's selection (`useSelection`): the row under the pointer is selected, marked rows act together. */
  selection: {
    marked: ReadonlySet<string>;
    markedIds: readonly string[];
    select: (key: string) => void;
    elementOf: (key: string) => HTMLElement | undefined;
  };
  /** The menu is about to show: the board puts down a card a long press had also picked up. */
  onOpen?: () => void;
  disabled?: boolean;
  /** The element around the rows or cards, each of which carries `data-item-key`. */
  children: ReactElement<CaptureProps>;
};

/**
 * The context menu of the rows of a list and the cards of a board (#694): right-click, long press, `Shift+F10` or the
 * `ContextMenu` key. Open, Open in new tab, then what the command menu lists for the issue (status, priority, assignee,
 * labels, cycle, move, subscribe, copy), or for all marked issues when the row is one of them. One menu for the whole
 * list, so rows stay cheap. A right-click beside the rows keeps the browser's own menu.
 */
export function IssueContextMenu({ workspace, selection, onOpen, disabled, children }: Props) {
  const [open, setOpen] = useState(false);
  const [target, setTarget] = useState<Target | null>(null);
  const [slot] = useState(createSlot);
  const pressed = useRef<string | null>(null);
  const sessions = useRef(0);
  const afterClose = useRef<(() => void) | null>(null);

  /** Notes the row or card under a right-click or a finger, `null` beside them. */
  const press = (event: SyntheticEvent<HTMLElement>) => {
    const item = (event.target as Element).closest<HTMLElement>('[data-item-key]');
    // A picker's popup is inside the list for React but not in the page: it is not a row either.
    pressed.current = item && event.currentTarget.contains(item) ? (item.dataset.itemKey ?? null) : null;
  };

  const change = (next: boolean) => {
    if (next) {
      const key = pressed.current;
      if (key === null) return;
      onOpen?.();
      selection.select(key);
      const marked = selection.marked.has(key);
      const issueIds = marked ? issuesOfItemKeys(selection.markedIds) : [issueOfItemKey(key)];
      sessions.current += 1;
      setTarget({ session: sessions.current, key, issueIds, marked });
    }
    setOpen(next);
  };

  // A command closes the menu by being picked; one that opens a dialog does so once the menu is gone.
  const menu: CommandRunContext = {
    close: () => {},
    afterClose: (then) => {
      afterClose.current = then;
    },
  };

  return (
    <>
      <ContextMenu
        open={open}
        onOpenChange={change}
        onOpenChangeComplete={(next) => {
          if (next) return;
          const then = afterClose.current;
          afterClose.current = null;
          then?.();
        }}
        disabled={disabled}
        popup={target && <TargetPopup slot={slot} target={target} elementOf={selection.elementOf} menu={menu} />}
      >
        {cloneElement(children, {
          onContextMenuCapture: (event) => {
            press(event);
            // Beside the rows the event goes no further, so the browser shows its own menu.
            if (pressed.current === null) event.stopPropagation();
          },
          // A long press beside the rows finds nothing to open (`change`).
          onTouchStartCapture: press,
        })}
      </ContextMenu>
      {/* Stays after the menu closed, for the dialog one of its commands opens. */}
      {target &&
        (target.marked ? (
          <BulkTarget key={target.session} issueIds={target.issueIds} slot={slot} />
        ) : (
          <IssueTarget key={target.session} issueId={target.issueIds[0] ?? ''} workspace={workspace} slot={slot} />
        ))}
    </>
  );
}

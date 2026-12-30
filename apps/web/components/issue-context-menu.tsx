'use client';

import { IconArrowUpRight, IconExternalLink } from '@tabler/icons-react';
import {
  cloneElement,
  type ReactElement,
  type SyntheticEvent,
  type TouchEvent,
  useEffect,
  useLayoutEffect,
  useMemo,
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
      'set-estimate',
      'set-due-date',
      'add-to-cycle',
      'remove-from-cycle',
      'set-milestone',
      'move',
    ],
  },
  // One issue has one command under `subscribe`; marked issues have both (#702).
  { id: 'follow', names: ['subscribe', 'unsubscribe', 'remind', 'remove-reminder'] },
  { id: 'copy', names: ['copy-id', 'copy-link', 'copy-branch', 'copy-markdown', 'copy-prompt'] },
  { id: 'lifecycle', names: ['duplicate', 'duplicate-all', 'archive', 'unarchive', 'delete'] },
] as const;

/** How far a finger may travel and still be where it was pressed: what a long press allows. */
const STILL = 10;

function toItem(command: Command, menu: CommandRunContext): MenuItem {
  const item = {
    id: command.id,
    label: command.title.replace(/…$/, ''),
    icon: command.icon,
    shortcut: command.shortcut,
    tone: command.id.endsWith(':delete') ? ('danger' as const) : undefined,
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
  // Labels are on or off one by one; every other value of an issue is one of the choices.
  const exclusive = !command.id.endsWith(':labels');
  return {
    ...item,
    submenu: (step ? step.commands : []).map((row) => ({
      id: row.id,
      label: row.title,
      leading: row.leading,
      checked: row.checked,
      exclusive,
      onSelect: () => void row.run(menu),
    })),
  };
}

/** The sections of a row's or card's menu, built from the commands the command menu lists for the same issues. */
function sectionsOf(commands: readonly Command[], menu: CommandRunContext): MenuSection[] {
  const byName = new Map(commands.map((command) => [command.id.slice(command.id.indexOf(':') + 1), command]));
  return SECTIONS.map(({ id, names }) => {
    const items = names.flatMap((name) => {
      const command = byName.get(name);
      return command ? [toItem(command, menu)] : [];
    });
    // A finger has no tooltip, so why a row can't be picked is written under the section too.
    const off = items.find((item) => item.disabledReason);
    return { id, items, footnote: off && `${off.label}: ${off.disabledReason}` };
  }).filter((section) => section.items.length > 0);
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

/** What the menu opened on: its row's issue, or, on a marked row, whatever is marked now. */
type Target = { session: number; key: string; issueId: string; marked: boolean };

function TargetPopup({
  slot,
  target,
  count,
  elementOf,
  menu,
}: {
  slot: Slot;
  target: Target;
  /** How many issues the menu acts on: the marks can change while it is open. */
  count: number;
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
      label={target.marked ? `Actions for ${issuesText(count)}` : 'Issue actions'}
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
  onTouchStartCapture?: (event: TouchEvent<HTMLElement>) => void;
};

type Props = {
  /** The workspace slug of the address, for the copied link. */
  workspace: string;
  /** The list's or board's selection (`useSelection`): the row under the pointer is selected, marked rows act together. */
  selection: {
    marked: ReadonlySet<string>;
    markedIds: readonly string[];
    select: (key: string) => void;
    /** Whether the list or board still has this row or card. */
    has: (key: string) => boolean;
    elementOf: (key: string) => HTMLElement | undefined;
  };
  /**
   * Whether the press has also picked the card up, as a long press on a board does (its drag starts first). The menu
   * then waits for the finger to lift where it was: one that moves on is dragging the card.
   */
  held?: () => boolean;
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
export function IssueContextMenu({ workspace, selection, held, disabled, children }: Props) {
  const [open, setOpen] = useState(false);
  const [target, setTarget] = useState<Target | null>(null);
  const [slot] = useState(createSlot);
  const pressed = useRef<string | null>(null);
  /** Where a finger came down, and on what. */
  const touched = useRef<{ node: EventTarget; x: number; y: number } | null>(null);
  /** Stops waiting for a held card's finger to lift. */
  const waiting = useRef<(() => void) | null>(null);
  useEffect(() => () => waiting.current?.(), []);
  const markedIssueIds = useMemo(() => issuesOfItemKeys(selection.markedIds), [selection.markedIds]);
  // The row or the marks the menu is for can leave while it is open (another device, a closed group): it closes then.
  if (open && target && (target.marked ? markedIssueIds.length === 0 : !selection.has(target.key))) setOpen(false);
  const sessions = useRef(0);
  const afterClose = useRef<(() => void) | null>(null);

  /** Notes the row or card under a right-click or a finger, `null` beside them. */
  const press = (event: SyntheticEvent<HTMLElement>) => {
    const item = (event.target as Element).closest<HTMLElement>('[data-item-key]');
    // A picker's popup is inside the list for React but not in the page: it is not a row either.
    pressed.current = item && event.currentTarget.contains(item) ? (item.dataset.itemKey ?? null) : null;
  };

  const show = (key: string) => {
    selection.select(key);
    sessions.current += 1;
    setTarget({ session: sessions.current, key, issueId: issueOfItemKey(key), marked: selection.marked.has(key) });
    setOpen(true);
  };

  /** Opens on the finger's lift, unless it moved on first. */
  const showOnLift = (key: string) => {
    const touch = touched.current;
    if (!touch || waiting.current) return;
    const { node, x, y } = touch;
    const move = (event: Event) => {
      const at = (event as globalThis.TouchEvent).touches[0];
      if (at && (Math.abs(at.clientX - x) > STILL || Math.abs(at.clientY - y) > STILL)) stop();
    };
    const lift = (event: Event) => {
      stop();
      // No click and no mouse events made of the touch: they would open the issue, or close the menu.
      event.preventDefault();
      show(key);
    };
    const stop = () => {
      node.removeEventListener('touchmove', move);
      node.removeEventListener('touchend', lift);
      node.removeEventListener('touchcancel', stop);
      waiting.current = null;
    };
    node.addEventListener('touchmove', move);
    node.addEventListener('touchend', lift);
    node.addEventListener('touchcancel', stop);
    waiting.current = stop;
  };

  const change = (next: boolean) => {
    if (!next) return setOpen(false);
    const key = pressed.current;
    if (key === null) return;
    if (held?.()) showOnLift(key);
    else show(key);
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
          // Nothing is read for a closed menu. A command that goes on to ask (a move) keeps its target for the dialog.
          if (then) then();
          else setTarget(null);
        }}
        disabled={disabled}
        popup={
          target && (
            <TargetPopup
              slot={slot}
              target={target}
              count={markedIssueIds.length}
              elementOf={selection.elementOf}
              menu={menu}
            />
          )
        }
      >
        {cloneElement(children, {
          onContextMenuCapture: (event) => {
            press(event);
            // Beside the rows the event goes no further, so the browser shows its own menu.
            if (pressed.current === null) event.stopPropagation();
          },
          // A long press beside the rows finds nothing to open (`change`).
          onTouchStartCapture: (event) => {
            press(event);
            waiting.current?.();
            const touch = event.touches[0];
            touched.current = touch ? { node: event.target, x: touch.clientX, y: touch.clientY } : null;
          },
        })}
      </ContextMenu>
      {/* Stays after the menu closed, for the dialog one of its commands opens. */}
      {target &&
        (target.marked ? (
          <BulkTarget key={target.session} issueIds={markedIssueIds} slot={slot} />
        ) : (
          <IssueTarget key={target.session} issueId={target.issueId} workspace={workspace} slot={slot} />
        ))}
    </>
  );
}

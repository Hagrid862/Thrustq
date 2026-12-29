'use client';

import { ContextMenu as BaseContextMenu } from '@base-ui/react/context-menu';
import {
  ContextMenu as LurtContextMenu,
  Menu as LurtMenu,
  MenuItem as LurtMenuItem,
  MenuCheckboxItem,
  MenuContent,
  MenuGroup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuSubmenu,
  MenuSubmenuTrigger,
  MenuTrigger,
} from '@lurtia/lurt';
import type { Icon as TablerIcon } from '@tabler/icons-react';
import {
  createContext,
  Fragment,
  type KeyboardEvent,
  type ReactElement,
  type ReactNode,
  type Ref,
  useContext,
  useRef,
} from 'react';
import type { ShortcutId } from '../lib/shortcuts/definitions';
import { useShortcutHint } from '../lib/shortcuts/hooks';
import { singleKeyShortcutsEnabled } from '../lib/shortcuts/preference';
import { Icon } from './icon';
import { ShortcutKeys } from './shortcut-keys';

/** `default`, or `danger` for a destructive item ("Remove Ana", "Sign out"): `danger/text` on label and icon. */
export type MenuItemTone = 'default' | 'danger';

/** One row of a menu. */
export type MenuItem = {
  /** Unique within its menu (the React key). */
  id: string;
  /** Verb first, and the item's accessible name ("Set status", "Copy link", "Remove Ana"). Matched by type-ahead. */
  label: string;
  /** The 16 × 16 leading icon, decorative. */
  icon?: TablerIcon;
  /** A ready-made leading element instead of `icon` (a status icon, an avatar), decorative. */
  leading?: ReactNode;
  /** Something after the label, such as a count. It is read as part of the item's name. */
  trailing?: ReactNode;
  /**
   * Makes it a value that is on or off (`menuitemcheckbox`): a check at the end when it is on, such as the issue's
   * status or a label it has.
   */
  checked?: boolean;
  /** With `checked`: the value is one choice of its list (`menuitemradio`), not one that is on or off by itself. */
  exclusive?: boolean;
  /**
   * The action's shortcut in the registry: a keycap ("S" on "Set status") and `aria-keyshortcuts`. A hint
   * only: the screen binds the key.
   */
  shortcut?: ShortcutId;
  /**
   * `danger` puts the label and icon in `danger/text`. The label still carries the verb (the red is
   * never the only signal), the item comes last behind a divider, and a removal opens a `ConfirmDialog`.
   */
  tone?: MenuItemTone;
  /** Shown as `text/disabled` and never runs. The arrows stop on it, so its reason can be heard. */
  disabled?: boolean;
  /** Why it's disabled ("Already assigned to you"): a second line under the label, and its accessible description. */
  disabledReason?: string;
  /** Runs when the item is picked (click, `Enter`, `Space`). The menu closes first. Ignored with `submenu`. */
  onSelect?: () => void;
  /** Makes it a submenu trigger with a trailing chevron: `→` or `Enter` opens it, `←` closes it. */
  submenu?: MenuItems;
};

/** A run of items. Sections are split by a line; `label` adds a group heading. */
export type MenuSection = {
  id: string;
  /** A small heading over the section that names its `role="group"`. */
  label?: string;
  items: readonly MenuItem[];
  /**
   * A line under the section: why its items are disabled, said once for all of them. It describes the group.
   */
  footnote?: string;
};

/** Items, or sections of items with dividers between them. */
export type MenuItems = readonly MenuItem[] | readonly MenuSection[];

function toSections(items: MenuItems): readonly MenuSection[] {
  const first = items[0];
  if (first === undefined) return [];
  return 'items' in first ? (items as readonly MenuSection[]) : [{ id: 'items', items: items as readonly MenuItem[] }];
}

/**
 * `↑` / `↓` or `J` / `K` (accessibility.md): `J` and `K` are replayed as arrows for Base UI's list navigation. With the
 * single-key shortcuts off they are ordinary letters, for type-ahead.
 */
function jkToArrows(event: KeyboardEvent<HTMLDivElement>) {
  if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  if (!singleKeyShortcutsEnabled()) return;
  const key =
    event.key === 'j' || event.key === 'J' ? 'ArrowDown' : event.key === 'k' || event.key === 'K' ? 'ArrowUp' : null;
  if (!key) return;
  // Not a type-ahead letter: J and K always move.
  event.preventDefault();
  event.stopPropagation();
  event.target.dispatchEvent(new globalThis.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
}

/**
 * What the kinds of row share: icon, keycap, why it can't be picked. A reason the section's footnote already gives is
 * not drawn again under every row, only read with it.
 */
function useRowProps(item: MenuItem, footnote: string | undefined) {
  const { aria } = useShortcutHint(item.shortcut);
  const reason = item.disabled ? item.disabledReason : undefined;
  const inFootnote = reason !== undefined && reason === footnote;
  return {
    // Type-ahead goes by the label alone, not by the count or the keycap after it.
    label: item.label,
    'aria-keyshortcuts': aria,
    icon: item.icon ? (
      <Icon as={item.icon} className={item.tone === 'danger' ? undefined : 'text-text-secondary'} />
    ) : (
      item.leading
    ),
    shortcut:
      item.trailing !== undefined || item.shortcut ? (
        <>
          {item.trailing}
          {item.shortcut && <ShortcutKeys shortcut={item.shortcut} aria-hidden />}
        </>
      ) : undefined,
    disabled: item.disabled,
    unavailable: inFootnote ? undefined : reason,
    'aria-description': inFootnote ? reason : undefined,
  };
}

function Row({ item, footnote }: { item: MenuItem; footnote?: string }) {
  const props = useRowProps(item, footnote);
  const select = () => item.onSelect?.();
  if (item.submenu) {
    return (
      <MenuSubmenu>
        <MenuSubmenuTrigger {...props} openOnHover>
          {item.label}
        </MenuSubmenuTrigger>
        <Popup label={item.label} items={item.submenu} />
      </MenuSubmenu>
    );
  }
  if (item.checked !== undefined && item.exclusive) {
    return (
      <MenuRadioItem {...props} value={item.id} closeOnClick onClick={select}>
        {item.label}
      </MenuRadioItem>
    );
  }
  if (item.checked !== undefined) {
    return (
      <MenuCheckboxItem {...props} checked={item.checked} closeOnClick onClick={select}>
        {item.label}
      </MenuCheckboxItem>
    );
  }
  return (
    <LurtMenuItem {...props} variant={item.tone === 'danger' ? 'danger' : 'default'} onClick={select}>
      {item.label}
    </LurtMenuItem>
  );
}

/** Lurt's popup around the rows. What is longer than the window (labels, people, projects) scrolls inside it. */
function Popup({
  label,
  items,
  ref,
  finalFocus,
  side,
  align,
}: {
  label?: string;
  items: MenuItems;
  ref?: Ref<HTMLDivElement>;
  finalFocus?: () => HTMLElement | boolean;
  side?: 'top' | 'bottom' | 'left' | 'right';
  align?: 'start' | 'center' | 'end';
}) {
  return (
    <MenuContent
      ref={ref}
      finalFocus={finalFocus}
      aria-label={label}
      // On the way down: a disabled item keeps the keys it gets for itself.
      onKeyDownCapture={jkToArrows}
      placement={side}
      align={align}
      // As wide as its longest row, from Lurt's own width up: a label and its keycap both fit.
      className="w-auto min-w-58 max-w-80"
    >
      {toSections(items).map((section, index) => (
        <Fragment key={section.id}>
          {index > 0 && <MenuSeparator />}
          <Section section={section} />
        </Fragment>
      ))}
    </MenuContent>
  );
}

function Section({ section }: { section: MenuSection }) {
  let rows: ReactNode = section.items.map((item) => <Row key={item.id} item={item} footnote={section.footnote} />);
  if (section.items.some((item) => item.exclusive)) {
    const chosen = section.items.find((item) => item.checked)?.id ?? null;
    rows = <MenuRadioGroup value={chosen}>{rows}</MenuRadioGroup>;
  }
  if (!section.label && !section.footnote) return rows;
  return (
    <MenuGroup label={section.label} footnote={section.footnote}>
      {rows}
    </MenuGroup>
  );
}

type SharedProps = {
  /** The rows. Data rather than children, so every menu has the same rows, dividers and keycaps. */
  items: MenuItems;
  /** The menu's accessible name, when the trigger's text isn't one ("Issue actions"). */
  label?: string;
  /** Controlled open state. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  disabled?: boolean;
};

type DropdownMenuProps = SharedProps & {
  /**
   * The button that opens the menu, e.g. an `IconButton` "More". It gets `aria-haspopup="menu"`,
   * `aria-expanded` and focus back when the menu closes. Its own `ref` is kept, so a `ConfirmDialog`
   * opened from an item can return focus to it.
   */
  trigger: ReactElement;
  side?: 'top' | 'bottom' | 'left' | 'right';
  align?: 'start' | 'center' | 'end';
  /**
   * What gets focus when the menu closes, when it isn't the trigger: an element, or `true` for the trigger. For an
   * item that takes the trigger away, or opens something that takes focus.
   */
  finalFocus?: () => HTMLElement | boolean;
};

/**
 * `menu` as a dropdown (components.md, accessibility.md "Menus and command menu"): the workspace menu,
 * the issue view's "⋯". `role="menu"` with `role="menuitem"` rows and roving focus: `↑` / `↓` or
 * `J` / `K` move (a disabled item can be reached and says why), letters jump by type-ahead, `Enter` runs, `→` / `←`
 * open and close a submenu, `Esc` closes and returns focus to the trigger. Built on
 * Lurt's `Menu`; screens use this component.
 */
export function DropdownMenu({
  trigger,
  items,
  label,
  open,
  onOpenChange,
  disabled,
  side = 'bottom',
  align = 'start',
  finalFocus,
}: DropdownMenuProps) {
  return (
    <LurtMenu open={open} onOpenChange={(next) => onOpenChange?.(next)} disabled={disabled}>
      <MenuTrigger render={trigger} />
      <Popup label={label} items={items} finalFocus={finalFocus} side={side} align={align} />
    </LurtMenu>
  );
}

/** `Shift+F10` and the `ContextMenu` key open the menu from the keyboard (components.md, `issue`). */
function isContextMenuKey(event: KeyboardEvent) {
  return event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey);
}

type ContextMenuProps = Omit<SharedProps, 'items'> & {
  /** The menu is closed and gone, or open and in place. */
  onOpenChangeComplete?: (open: boolean) => void;
  /**
   * The area that opens the menu on right-click, long press, `Shift+F10` or the `ContextMenu` key: an
   * issue row, a sidebar item. One element; it keeps its own role and focus, and gets focus back on close.
   */
  children: ReactElement;
} & (
    | { items: MenuItems; popup?: never }
    /** A `ContextMenuPopup` of the caller's own, for items that are read only while the menu is open. */
    | { items?: never; popup: ReactNode }
  );

/** The open popup of the context menu around it, for the keyboard's first row. */
const ContextPopupRef = createContext<Ref<HTMLDivElement> | undefined>(undefined);

/** The popup of a `ContextMenu`, for its `popup` prop. `finalFocus` says where focus goes when it closes. */
export function ContextMenuPopup({
  items,
  label,
  finalFocus,
}: {
  items: MenuItems;
  label?: string;
  finalFocus?: () => HTMLElement | boolean;
}) {
  const ref = useContext(ContextPopupRef);
  return <Popup ref={ref} label={label} items={items} finalFocus={finalFocus} />;
}

/**
 * `menu` as a context menu (components.md `issue`): the same rows and keys as `DropdownMenu`, opened
 * at the pointer by a right-click, or under the focused element by `Shift+F10` or the `ContextMenu`
 * key (browsers don't all fire `contextmenu` for those). Lurt's popup on Base UI's
 * trigger: Lurt's own would make a list row a `Tab` stop of its own.
 */
export function ContextMenu({
  children,
  items,
  popup,
  label,
  open,
  onOpenChange,
  onOpenChangeComplete,
  disabled,
}: ContextMenuProps) {
  const popupRef = useRef<HTMLDivElement>(null);
  const fromKeyboard = useRef(false);

  const openFromKeyboard = (event: KeyboardEvent<HTMLElement>) => {
    if (disabled || !isContextMenuKey(event)) return;
    fromKeyboard.current = true;
    const target = event.target as HTMLElement;
    const rect = target.getBoundingClientRect();
    // Base UI opens at the event's point: the focused element's bottom-left corner.
    const taken = !target.dispatchEvent(
      new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: rect.left, clientY: rect.bottom }),
    );
    // Nothing to open here (a caller stopped it): the key stays the browser's, which then shows its own menu.
    if (taken) event.preventDefault();
    else fromKeyboard.current = false;
  };

  return (
    <LurtContextMenu
      open={open}
      onOpenChange={(next) => onOpenChange?.(next)}
      onOpenChangeComplete={(next) => {
        // Opened from the keyboard, the first row is active at once, as in a dropdown opened with `Enter`.
        if (next && fromKeyboard.current) {
          popupRef.current?.dispatchEvent(new globalThis.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
        }
        fromKeyboard.current = false;
        onOpenChangeComplete?.(next);
      }}
      disabled={disabled}
    >
      <BaseContextMenu.Trigger render={children} onKeyDown={openFromKeyboard} />
      <ContextPopupRef value={popupRef}>
        {items ? <ContextMenuPopup label={label} items={items} /> : popup}
      </ContextPopupRef>
    </LurtContextMenu>
  );
}

'use client';

import { ContextMenu as BaseContextMenu } from '@base-ui/react/context-menu';
import { Menu as BaseMenu } from '@base-ui/react/menu';
import type { BaseUIEvent } from '@base-ui/react/types';
import { IconCheck, IconChevronLeft, IconChevronRight, type Icon as TablerIcon } from '@tabler/icons-react';
import {
  createContext,
  type KeyboardEvent,
  type ReactElement,
  type ReactNode,
  type Ref,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';
import { cx } from '../lib/cx';
import type { ShortcutId } from '../lib/shortcuts/definitions';
import { useShortcutHint } from '../lib/shortcuts/hooks';
import { singleKeyShortcutsEnabled } from '../lib/shortcuts/preference';
import { useNoBoard, usePhone } from '../lib/use-phone';
import { Icon } from './icon';
import { overlayItemClass, overlayMotion, overlaySurface, scrimClass, sheetMotion } from './overlay';
import { SheetClose, SheetHeader } from './sheet-header';
import { ShortcutKeys } from './shortcut-keys';
import { Tooltip } from './tooltip';

/** `default`, or `danger` for a destructive item ("Remove Ana", "Sign out"): `danger/text` on label and icon. */
export type MenuItemTone = 'default' | 'danger';

/** One row of a menu: a `picker/item`. */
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
  /** Shown as `text/disabled`; the arrows, type-ahead and the pointer skip it. */
  disabled?: boolean;
  /** Why it's disabled ("Already assigned to you"): its accessible description and a tooltip on hover. */
  disabledReason?: string;
  /** Runs when the item is picked (click, `Enter`, `Space`). The menu closes first. Ignored with `submenu`. */
  onSelect?: () => void;
  /** Makes it a submenu trigger with a trailing chevron: `→` or `Enter` opens it, `←` closes it. */
  submenu?: MenuItems;
};

/** A run of items. Sections are split by a `border/default` divider; `label` adds a group heading. */
export type MenuSection = {
  id: string;
  /** A small heading over the section (`type/small-medium`, `text/tertiary`) that names its `role="group"`. */
  label?: string;
  items: readonly MenuItem[];
  /**
   * A line under the section, `text/tertiary`: why an item of it is disabled, for whoever doesn't hover it. Hidden
   * from screen readers, which hear the reason as the item's own description (`disabledReason`).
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
function jkToArrows(event: BaseUIEvent<KeyboardEvent<HTMLDivElement>>) {
  if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  if (!singleKeyShortcutsEnabled()) return;
  const key =
    event.key === 'j' || event.key === 'J' ? 'ArrowDown' : event.key === 'k' || event.key === 'K' ? 'ArrowUp' : null;
  if (!key) return;
  // Not a type-ahead letter: J and K always move.
  event.preventDefault();
  event.preventBaseUIHandler();
  event.target.dispatchEvent(new globalThis.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
}

/**
 * On phones a menu is a bottom sheet like the pickers, not a floating list that runs off the screen, and a submenu
 * takes its parent's place in that one sheet, under a row that leads back, never a second card over the first. This is
 * the way into a submenu there; `null` where menus float.
 */
const InSheet = createContext<((id: string) => void) | null>(null);
const sheetPositioner = 'fixed! inset-x-8! top-auto! bottom-8! transform-none!';
const sheetPopup = `w-full max-h-[70dvh] rounded-12 ${sheetMotion}`;

/** Closes the context menu around a popup, for the "×" of its sheet. */
const CloseContextMenu = createContext<(() => void) | null>(null);

/**
 * The header of a menu's sheet. A menu holds only items, so this is for the eye and the finger: the menu is already
 * named by its label, and `Esc` or a tap on the scrim closes it. It stays put over a list that scrolls.
 */
function MenuSheetHeader({ title, onClose }: { title: string; onClose?: () => void }) {
  return (
    <div aria-hidden className="sticky -top-4 z-10 -mt-4 shrink-0 bg-surface-overlay pt-4">
      <SheetHeader title={title}>
        <SheetClose tabIndex={-1} onClick={onClose} />
      </SheetHeader>
    </div>
  );
}

/** The inside of a row: leading icon, label, keycap, submenu chevron. */
function ItemContent({ item, submenu = false }: { item: MenuItem; submenu?: boolean }) {
  const danger = item.tone === 'danger';
  return (
    <>
      {item.icon && (
        <Icon
          as={item.icon}
          className={cx(
            'shrink-0',
            danger ? 'text-danger-text' : 'text-text-secondary',
            'group-data-disabled/item:text-text-disabled',
          )}
        />
      )}
      {!item.icon && item.leading !== undefined && (
        <span aria-hidden className="flex size-16 shrink-0 items-center justify-center">
          {item.leading}
        </span>
      )}
      <span className="min-w-0 flex-1 truncate">{item.label}</span>
      {item.trailing}
      {item.shortcut && <ShortcutKeys shortcut={item.shortcut} aria-hidden />}
      {item.checked && (
        <Icon as={IconCheck} className="shrink-0 text-accent-text group-data-disabled/item:text-text-disabled" />
      )}
      {submenu && (
        <Icon
          as={IconChevronRight}
          className="shrink-0 text-text-secondary group-data-disabled/item:text-text-disabled"
        />
      )}
    </>
  );
}

function itemClass(item: MenuItem) {
  return cx(overlayItemClass, item.tone === 'danger' && 'not-data-disabled:text-danger-text');
}

/**
 * A disabled row outside Base UI's item list, so the arrows, type-ahead and hover skip it
 * (accessibility.md; Base UI would highlight disabled items). Announced with `aria-disabled`.
 */
function DisabledItem({ item, submenu }: { item: MenuItem; submenu: boolean }) {
  const { aria } = useShortcutHint(item.shortcut);
  const row = (
    // A disabled menu item is never focused: the roving focus skips it.
    // biome-ignore lint/a11y/useFocusableInteractive: see above.
    <div
      role="menuitem"
      aria-disabled="true"
      aria-haspopup={submenu ? 'menu' : undefined}
      aria-keyshortcuts={aria}
      aria-description={item.disabledReason}
      data-disabled=""
      // A click would move focus to the popup and lose the keyboard position.
      onMouseDown={(event) => event.preventDefault()}
      className={itemClass(item)}
    >
      <ItemContent item={item} submenu={submenu} />
    </div>
  );
  return item.disabledReason ? (
    <Tooltip label={item.disabledReason} side="right">
      {row}
    </Tooltip>
  ) : (
    row
  );
}

function Row({ item }: { item: MenuItem }) {
  const submenu = item.submenu !== undefined;
  const { aria } = useShortcutHint(item.shortcut);
  const enter = useContext(InSheet);
  if (item.disabled) return <DisabledItem item={item} submenu={submenu} />;
  if (item.submenu && enter) {
    return (
      <BaseMenu.Item
        label={item.label}
        aria-keyshortcuts={aria}
        aria-haspopup="menu"
        closeOnClick={false}
        onClick={() => enter(item.id)}
        onKeyDown={(event) => {
          if (event.key === 'ArrowRight') enter(item.id);
        }}
        className={itemClass(item)}
      >
        <ItemContent item={item} submenu />
      </BaseMenu.Item>
    );
  }
  if (item.submenu) {
    return (
      <BaseMenu.SubmenuRoot>
        <BaseMenu.SubmenuTrigger
          label={item.label}
          aria-keyshortcuts={aria}
          openOnHover
          className={cx(itemClass(item), 'data-popup-open:bg-surface-overlay-hover')}
        >
          <ItemContent item={item} submenu />
        </BaseMenu.SubmenuTrigger>
        <BaseMenu.Portal>
          <BaseMenu.Positioner
            side="right"
            align="start"
            alignOffset={-5}
            sideOffset={4}
            collisionPadding={8}
            className="z-50"
          >
            <Popup label={item.label} items={item.submenu} />
          </BaseMenu.Positioner>
        </BaseMenu.Portal>
      </BaseMenu.SubmenuRoot>
    );
  }
  if (item.checked !== undefined && item.exclusive) {
    return (
      <BaseMenu.RadioItem
        value={item.id}
        label={item.label}
        aria-keyshortcuts={aria}
        closeOnClick
        onClick={() => item.onSelect?.()}
        className={itemClass(item)}
      >
        <ItemContent item={item} />
      </BaseMenu.RadioItem>
    );
  }
  if (item.checked !== undefined) {
    return (
      <BaseMenu.CheckboxItem
        label={item.label}
        aria-keyshortcuts={aria}
        checked={item.checked}
        closeOnClick
        onClick={() => item.onSelect?.()}
        className={itemClass(item)}
      >
        <ItemContent item={item} />
      </BaseMenu.CheckboxItem>
    );
  }
  return (
    <BaseMenu.Item
      label={item.label}
      aria-keyshortcuts={aria}
      onClick={() => item.onSelect?.()}
      className={itemClass(item)}
    >
      <ItemContent item={item} />
    </BaseMenu.Item>
  );
}

/** The submenu a sheet has been led into: the rows along `path`, as far as they still exist. */
function submenuAt(items: MenuItems, path: readonly string[]) {
  let current = items;
  let title: string | undefined;
  let depth = 0;
  for (const id of path) {
    const next = toSections(current)
      .flatMap((section) => section.items)
      .find((item) => item.id === id);
    if (!next?.submenu) break;
    current = next.submenu;
    title = next.label;
    depth += 1;
  }
  return { items: current, title, depth };
}

/** `menu` (components.md): level 3, 240 wide, `space/4` padding, `picker/item` rows, `border/default` dividers. */
function Popup({
  label,
  items,
  sheet,
  ref,
  finalFocus,
  onClose,
}: {
  label?: string;
  items: MenuItems;
  /** Phones: the bottom sheet, with its submenus inside it. */
  sheet?: boolean;
  /** What the sheet's "×" does. */
  onClose?: () => void;
  ref?: Ref<HTMLDivElement>;
  finalFocus?: () => HTMLElement | boolean;
}) {
  const [path, setPath] = useState<readonly string[]>([]);
  const shown = submenuAt(items, path);
  const own = useRef<HTMLDivElement>(null);
  const moved = useRef(false);
  // The row that had focus is gone with its list: the menu takes it, so the arrows go on from the top.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the depth is what moves.
  useEffect(() => {
    if (moved.current) own.current?.focus();
  }, [shown.depth]);
  const enter = (id: string) => {
    moved.current = true;
    setPath([...path, id]);
  };
  const back = () => {
    moved.current = true;
    setPath(path.slice(0, -1));
  };
  return (
    <BaseMenu.Popup
      ref={(element) => {
        own.current = element;
        if (typeof ref === 'function') ref(element);
        else if (ref) ref.current = element;
      }}
      finalFocus={finalFocus}
      aria-label={shown.title ?? label}
      onKeyDown={(event) => {
        jkToArrows(event);
        if (shown.depth > 0 && event.key === 'ArrowLeft') back();
      }}
      // A long list (labels, people, projects) scrolls inside the space the window leaves.
      className={cx(
        overlaySurface,
        'flex w-240 flex-col overflow-y-auto p-4',
        sheet ? sheetPopup : cx(overlayMotion, 'max-h-(--available-height)'),
      )}
    >
      {sheet && <MenuSheetHeader title={shown.title ?? label ?? 'Actions'} onClose={onClose} />}
      {shown.depth > 0 && (
        <>
          <BaseMenu.Item
            label="Back"
            closeOnClick={false}
            onClick={back}
            className={cx(overlayItemClass, 'text-text-secondary')}
          >
            <Icon as={IconChevronLeft} className="shrink-0" />
            {/* The sheet's title says where one is; the name says where this leads from. */}
            <span className="min-w-0 flex-1 truncate">
              Back<span className="sr-only"> from {shown.title}</span>
            </span>
          </BaseMenu.Item>
          <BaseMenu.Separator className="-mx-4 my-4 h-px shrink-0 bg-border-default" />
        </>
      )}
      <InSheet value={sheet ? enter : null}>
        {toSections(shown.items).map((section, index) => (
          <MenuGroup key={`${path.join('/')}/${section.id}`} section={section} divider={index > 0} />
        ))}
      </InSheet>
    </BaseMenu.Popup>
  );
}

function MenuGroup({ section, divider }: { section: MenuSection; divider: boolean }) {
  let rows: ReactNode = section.items.map((item) => <Row key={item.id} item={item} />);
  if (section.items.some((item) => item.exclusive)) {
    const chosen = section.items.find((item) => item.checked)?.id ?? null;
    rows = (
      <BaseMenu.RadioGroup value={chosen} className="flex flex-col">
        {rows}
      </BaseMenu.RadioGroup>
    );
  }
  return (
    <>
      {divider && <BaseMenu.Separator className="-mx-4 my-4 h-px shrink-0 bg-border-default" />}
      {section.label ? (
        <BaseMenu.Group className="flex flex-col">
          <BaseMenu.GroupLabel className="flex h-28 shrink-0 items-center px-8 text-small-medium text-text-tertiary">
            {section.label}
          </BaseMenu.GroupLabel>
          {rows}
        </BaseMenu.Group>
      ) : (
        rows
      )}
      {section.footnote && (
        <div aria-hidden className="px-8 py-4 text-small text-text-tertiary">
          {section.footnote}
        </div>
      )}
    </>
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
 * `J` / `K` move (disabled items are skipped), letters jump by type-ahead, `Enter` runs, `→` / `←`
 * open and close a submenu, `Esc` closes and returns focus to the trigger. The active row is the hover
 * fill plus a 1 px `accent/focus` outline. Built on Base UI `Menu`; screens use this component.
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
  const sheet = usePhone();
  const actions = useRef<BaseMenu.Root.Actions>(null);
  return (
    <BaseMenu.Root actionsRef={actions} open={open} onOpenChange={(next) => onOpenChange?.(next)} disabled={disabled}>
      <BaseMenu.Trigger render={trigger} />
      <BaseMenu.Portal>
        {sheet && <BaseMenu.Backdrop className={scrimClass} />}
        <BaseMenu.Positioner
          side={side}
          align={align}
          sideOffset={4}
          collisionPadding={8}
          className={cx('z-50', sheet && sheetPositioner)}
        >
          <Popup
            label={label}
            items={items}
            sheet={sheet}
            finalFocus={finalFocus}
            onClose={() => actions.current?.close()}
          />
        </BaseMenu.Positioner>
      </BaseMenu.Portal>
    </BaseMenu.Root>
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
  const close = useContext(CloseContextMenu);
  // A narrow window with a mouse keeps the menu at the pointer: the sheet is for the long press.
  const sheet = useNoBoard();
  return (
    <BaseContextMenu.Portal>
      {/* Only a sheet dims the page, as the phone pickers do. */}
      {sheet && <BaseContextMenu.Backdrop className={scrimClass} />}
      <BaseContextMenu.Positioner collisionPadding={8} className={cx('z-50', sheet && sheetPositioner)}>
        <Popup
          ref={ref}
          label={label}
          items={items}
          sheet={sheet}
          finalFocus={finalFocus}
          onClose={close ?? undefined}
        />
      </BaseContextMenu.Positioner>
    </BaseContextMenu.Portal>
  );
}

/**
 * `menu` as a context menu (components.md `issue`): the same rows and keys as `DropdownMenu`, opened
 * at the pointer by a right-click, or under the focused element by `Shift+F10` or the `ContextMenu`
 * key (browsers don't all fire `contextmenu` for those). Built on Base UI `ContextMenu`.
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
  const actions = useRef<BaseContextMenu.Root.Actions>(null);
  const close = useCallback(() => actions.current?.close(), []);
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
    <BaseContextMenu.Root
      actionsRef={actions}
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
        <CloseContextMenu value={close}>
          {items ? <ContextMenuPopup label={label} items={items} /> : popup}
        </CloseContextMenu>
      </ContextPopupRef>
    </BaseContextMenu.Root>
  );
}

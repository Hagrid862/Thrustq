'use client';

import { Combobox } from '@base-ui/react/combobox';
import { Popover } from '@base-ui/react/popover';
import { IconCheck, IconPlus, IconSearch } from '@tabler/icons-react';
import { type KeyboardEvent, type ReactElement, type ReactNode, useId, useRef, useState } from 'react';
import { cx } from '../lib/cx';
import { Icon } from './icon';
import { Kbd } from './kbd';

/**
 * The level-3 surface every popover, menu and picker shares (components.md, tokens.md "Level 3"):
 * `surface/overlay`, 1 px `border/strong`, `radius/8`, `shadow/overlay` (the token switches to the
 * light shadow in light mode). Width and padding are the component's own.
 */
export const overlaySurface = 'rounded-8 border border-border-strong bg-surface-overlay shadow-overlay outline-none';

/**
 * Enter and exit of menus, pickers and popovers (tokens.md, Motion): opacity and scale .98 → 1,
 * 140 ms in with the menu easing, 100 ms out with ease-in. Transitions on Base UI's
 * `data-starting-style` / `data-ending-style`, never keyframes, so reduced motion keeps the fade only.
 */
export const overlayMotion =
  'origin-(--transform-origin) transition-[opacity,scale] duration-(--motion-menu-in) ease-(--motion-menu-in-easing) data-ending-style:duration-(--motion-menu-out) data-ending-style:ease-(--motion-menu-out-easing) data-starting-style:scale-98 data-starting-style:opacity-0 data-ending-style:scale-98 data-ending-style:opacity-0';

/**
 * `picker/item` (components.md): the 32 px row of every list on `surface/overlay`, `radius/4`,
 * `space/8` padding and gap, `type/body`. Hover `surface/overlay-hover`, pressed
 * `surface/overlay-pressed`; the active (keyboard-highlighted) row adds a 1 px `accent/focus` inner
 * outline to the hover fill, so it never depends on the tint alone. Disabled is `text/disabled`.
 */
export const pickerItemClass = cx(
  'group/item flex h-menu-item cursor-default select-none items-center gap-8 rounded-4 px-8 text-body text-text-primary outline-none',
  'not-data-disabled:hover:bg-surface-overlay-hover not-data-disabled:active:bg-surface-overlay-pressed',
  'data-highlighted:bg-surface-overlay-hover data-highlighted:outline-1 data-highlighted:outline-accent-focus data-highlighted:-outline-offset-1 data-highlighted:outline-solid',
  'data-disabled:text-text-disabled',
);

/** One option of a picker. */
export type PickerItem = {
  /** Unique within the picker; what `value` and `onValueChange` carry. */
  value: string;
  /** The visible text and the option's accessible name. Matched by the filter. */
  label: string;
  /**
   * The 16 × 16 leading slot: a status or priority icon, an `Avatar` at `size={16}`, a label dot or
   * an icon. Decorative here (hidden from assistive tech): the label already names the option.
   */
  leading?: ReactNode;
  /** The action's own keyboard shortcut, shown as a keycap ("I" on "Assign to me"). A hint only. */
  shortcut?: string;
  /** Extra words the filter matches, e.g. a person's email. Not shown. */
  keywords?: readonly string[];
  /** Shown as `text/disabled`, skipped by the arrows, can't be picked. */
  disabled?: boolean;
};

/** A run of options; sections are split by a `border/default` divider ("Assign to me" | "Unassigned" | people). */
export type PickerSection = {
  id: string;
  items: readonly PickerItem[];
};

/** The "Create …" row offered when the query matches nothing (the labels picker). */
export type PickerCreate = {
  /** The row's text for the query, e.g. `(query) => \`Create label “${query}”\``. */
  label: (query: string) => string;
  /** Called with the trimmed query when the row is picked. The picker clears the query and stays as it is. */
  onCreate: (query: string) => void;
  /**
   * Why creating isn't possible right now ("Needs a connection"). The row shows disabled with this
   * line under it, and can't be picked.
   */
  unavailable?: string;
};

type BaseProps = {
  /** The button that opens the picker. It gets `aria-haspopup="listbox"`, `aria-expanded` and focus back on close. */
  trigger: ReactElement;
  /** The accessible name of the filter input and the list, e.g. "Change status". */
  label: string;
  /** The filter's placeholder, `text/tertiary`. */
  placeholder?: string;
  items: readonly PickerItem[] | readonly PickerSection[];
  create?: PickerCreate;
  /** Controlled open state, e.g. to open from the `S` / `P` / `A` / `L` shortcuts. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  disabled?: boolean;
};

type SingleProps = BaseProps & {
  multiple?: false;
  /** The checked option, `null` for none. Leave out for an uncontrolled picker. */
  value?: string | null;
  defaultValue?: string | null;
  /** Called when an option is picked. The picker then closes. */
  onValueChange?: (value: string | null) => void;
};

type MultipleProps = BaseProps & {
  /** Checks several options; picking toggles the check and the picker stays open (labels). */
  multiple: true;
  value?: readonly string[];
  defaultValue?: readonly string[];
  onValueChange?: (value: string[]) => void;
};

export type PickerProps = SingleProps | MultipleProps;

/** The popover keeps focus until `Esc` or a pick (accessibility.md); Base UI would close it on `Tab`. */
function keepFocus(event: KeyboardEvent<HTMLInputElement>) {
  if (event.key === 'Tab') event.preventDefault();
}

/** The inside of a `picker/item`: leading slot, label, keycap, check. */
function ItemContent({ item, checked }: { item: PickerItem; checked: boolean }) {
  return (
    <>
      {item.leading && (
        <span aria-hidden className="grid size-16 shrink-0 place-items-center">
          {item.leading}
        </span>
      )}
      <span className="min-w-0 flex-1 truncate">{item.label}</span>
      {item.shortcut && (
        <Kbd aria-hidden className="group-active/item:text-text-secondary">
          {item.shortcut}
        </Kbd>
      )}
      {/* Checked is the check icon in `accent/text`, never a tint alone. */}
      {checked && (
        <Icon as={IconCheck} className="shrink-0 text-accent-text group-data-disabled/item:text-text-disabled" />
      )}
    </>
  );
}

function CreateContent({ text }: { text: string }) {
  return (
    <>
      <span className="grid size-16 shrink-0 place-items-center text-text-secondary group-data-disabled/item:text-text-disabled">
        <Icon as={IconPlus} />
      </span>
      <span className="min-w-0 flex-1 truncate">{text}</span>
    </>
  );
}

/**
 * A disabled option outside Base UI's item list, so the arrows skip it and it can't be picked
 * (accessibility.md; Base UI would highlight disabled items). Announced with `aria-disabled`.
 */
function DisabledOption({
  selected = false,
  shortcut,
  describedBy,
  children,
}: {
  selected?: boolean;
  shortcut?: string;
  describedBy?: string;
  children: ReactNode;
}) {
  return (
    // Options in an `aria-activedescendant` listbox are never focused themselves; focus stays in the input.
    // biome-ignore lint/a11y/useFocusableInteractive: see above.
    <div
      role="option"
      aria-selected={selected}
      aria-disabled="true"
      aria-keyshortcuts={shortcut}
      aria-describedby={describedBy}
      data-disabled=""
      className={pickerItemClass}
    >
      {children}
    </div>
  );
}

/** One option: a Base UI item, or a `DisabledOption` the arrows skip. */
function Option({ item, checked }: { item: PickerItem; checked: boolean }) {
  const content = <ItemContent item={item} checked={checked} />;
  if (item.disabled) {
    return (
      <DisabledOption selected={checked} shortcut={item.shortcut}>
        {content}
      </DisabledOption>
    );
  }
  return (
    <Combobox.Item value={item.value} aria-keyshortcuts={item.shortcut} className={pickerItemClass}>
      {content}
    </Combobox.Item>
  );
}

/** The create row's value: a string no option uses. */
const CREATE = '\u0000create';

/** Lower case without accents, so "ana" finds "Ána" and "kow" finds "Kowalska". */
function fold(text: string) {
  return text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLocaleLowerCase();
}

function matches(item: PickerItem, query: string) {
  const needle = fold(query.trim());
  if (!needle) return true;
  return [item.label, ...(item.keywords ?? [])].some((text) => fold(text).includes(needle));
}

function toSections(items: readonly PickerItem[] | readonly PickerSection[]): readonly PickerSection[] {
  const first = items[0];
  if (first === undefined) return [];
  return 'items' in first
    ? (items as readonly PickerSection[])
    : [{ id: 'items', items: items as readonly PickerItem[] }];
}

/**
 * `picker` (components.md, accessibility.md "Pickers"): a combobox in a level-3 popover, 240 wide,
 * 4 px padding. A 32 px filter row (`icon/search` and the query), a `border/default` divider, then
 * `picker/item` rows. Typing narrows the list and makes the first match active; `↑` / `↓` move,
 * `Enter` picks, `Esc` closes and returns focus to the trigger, `Tab` stays inside.
 *
 * Focus stays in the filter input (`role="combobox"`); the active option is announced through
 * `aria-activedescendant`. Single pickers close on pick, `multiple` toggles checks and stays open.
 * With `create`, a query that matches nothing offers the create row instead of "No results".
 * Built on Base UI `Combobox`; screens use this component, never Base UI directly.
 */
export function Picker(props: PickerProps) {
  const { trigger, label, placeholder = 'Filter…', items, create, disabled } = props;
  const statusId = useId();
  const inputRef = useRef<HTMLInputElement>(null);

  const [query, setQuery] = useState('');
  const [openState, setOpenState] = useState(false);
  const open = props.open ?? openState;
  const setOpen = (next: boolean) => {
    setOpenState(next);
    props.onOpenChange?.(next);
  };

  // Values stay controlled inside, so the create row never lands in the selection.
  const [singleState, setSingleState] = useState<string | null>(props.multiple ? null : (props.defaultValue ?? null));
  const [multipleState, setMultipleState] = useState<readonly string[]>(
    props.multiple ? (props.defaultValue ?? []) : [],
  );

  const sections = toSections(items)
    .map((section) => ({ ...section, items: section.items.filter((item) => matches(item, query)) }))
    .filter((section) => section.items.length > 0);
  const trimmed = query.trim();
  const showCreate = create !== undefined && trimmed !== '' && sections.length === 0;
  const empty = sections.length === 0 && !showCreate;

  const runCreate = () => {
    if (!create || create.unavailable) return;
    create.onCreate(trimmed);
    setQuery('');
  };

  const selected = props.multiple
    ? (props.value ?? multipleState)
    : [props.value !== undefined ? props.value : singleState];

  const list = (
    <Combobox.List aria-label={label} className="max-h-320 scroll-py-4 overflow-y-auto empty:hidden">
      {sections.map((section, index) => (
        <Combobox.Group key={section.id} className="flex flex-col">
          {index > 0 && <Combobox.Separator className="-mx-4 my-4 h-px bg-border-default" />}
          {section.items.map((item) => (
            <Option key={item.value} item={item} checked={selected.includes(item.value)} />
          ))}
        </Combobox.Group>
      ))}
      {showCreate &&
        (create.unavailable ? (
          <DisabledOption describedBy={`${statusId}-create`}>
            <CreateContent text={create.label(trimmed)} />
          </DisabledOption>
        ) : (
          <Combobox.Item value={CREATE} className={pickerItemClass}>
            <CreateContent text={create.label(trimmed)} />
          </Combobox.Item>
        ))}
    </Combobox.List>
  );

  const body = (
    <>
      <div className="flex h-menu-item shrink-0 items-center gap-8 px-8">
        <Icon as={IconSearch} className="shrink-0 text-text-tertiary" />
        <Combobox.Input
          ref={inputRef}
          aria-label={label}
          placeholder={placeholder}
          onKeyDown={keepFocus}
          className="h-full min-w-0 flex-1 bg-transparent text-body text-text-primary outline-none placeholder:text-text-tertiary"
        />
      </div>
      <div className="-mx-4 my-4 h-px shrink-0 bg-border-default" />
      {list}
      {showCreate && create.unavailable && (
        <p id={`${statusId}-create`} className="px-8 py-4 text-small text-text-tertiary">
          {create.unavailable}
        </p>
      )}
      {/* Polite live region, always mounted so the change is announced (accessibility.md). */}
      <div role="status" aria-live="polite" className={cx(empty && 'flex h-menu-item items-center px-8')}>
        {empty && <span className="text-body text-text-tertiary">No results</span>}
      </div>
    </>
  );

  // The list lives inline in the popover: Base UI's own combobox trigger would turn the button into a
  // second, unnamed combobox. The popover owns the trigger, positioning, `Esc` and focus return.
  const shared = {
    inline: true,
    open,
    inputValue: query,
    onInputValueChange: (next: string) => setQuery(next),
    filter: null,
    // The first row is active as soon as the list opens, so `Enter` always picks something (components.md).
    // `Combobox.Root` types this as a boolean but passes it on to the shared combobox core, which has the
    // `'always'` mode (Base UI's `Autocomplete` uses it); pinned to 1.9.0 and covered by the tests.
    autoHighlight: 'always' as unknown as boolean,
    highlightItemOnHover: false,
  };

  const combobox = props.multiple ? (
    <Combobox.Root
      {...shared}
      multiple
      value={props.value ?? multipleState}
      onValueChange={(next: string[]) => {
        if (next.includes(CREATE)) {
          runCreate();
          return;
        }
        setMultipleState(next);
        props.onValueChange?.(next);
      }}
    >
      {body}
    </Combobox.Root>
  ) : (
    <Combobox.Root
      {...shared}
      value={props.value !== undefined ? props.value : singleState}
      onValueChange={(next: string | null) => {
        if (next === CREATE) {
          runCreate();
          return;
        }
        setSingleState(next);
        props.onValueChange?.(next);
        setOpen(false);
      }}
    >
      {body}
    </Combobox.Root>
  );

  return (
    <Popover.Root
      open={open}
      onOpenChange={(next) => setOpen(next)}
      onOpenChangeComplete={(next) => {
        if (!next) setQuery('');
      }}
      modal="trap-focus"
    >
      <Popover.Trigger render={trigger} disabled={disabled} />
      <Popover.Portal>
        <Popover.Positioner side="bottom" align="start" sideOffset={4} collisionPadding={8} className="z-50">
          <Popover.Popup
            aria-label={label}
            initialFocus={inputRef}
            className={cx(overlaySurface, overlayMotion, 'flex w-240 flex-col p-4')}
          >
            {combobox}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

'use client';

import { Picker as LurtPicker, type PickerOption, type PickerOptionGroup } from '@lurtia/lurt';
import {
  cloneElement,
  type KeyboardEvent,
  type ReactElement,
  type ReactNode,
  type Ref,
  useCallback,
  useRef,
  useState,
} from 'react';
import { fold } from '../lib/fold';
import type { ShortcutId } from '../lib/shortcuts/definitions';
import { ShortcutKeys } from './shortcut-keys';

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
  /** The action's shortcut in the registry, shown as a keycap ("I" on "Assign to me"). A hint only. */
  shortcut?: ShortcutId;
  /** Extra words the filter matches, e.g. a person's email. Not shown. */
  keywords?: readonly string[];
  /** Shown as `text/disabled`, skipped by the arrows, can't be picked. */
  disabled?: boolean;
};

/** A run of options; sections follow each other ("Assign to me", "Unassigned", then the people). */
export type PickerSection = {
  id: string;
  /** A heading over the options that names their `role="group"`, e.g. the team of the projects. */
  label?: string;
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
  /**
   * For a list that can't be filtered in place (a date that is typed, a search of every issue): what a typed query
   * lists, in place of the filtered `items`. Called with the trimmed, non-empty query.
   */
  search?: (query: string) => readonly PickerItem[] | readonly PickerSection[];
  /**
   * A line under the list, `text/tertiary`: why every option is disabled ("Needs a connection" on the project picker
   * offline). The options carry `disabled` themselves.
   */
  footnote?: string;
  /** Controlled open state, e.g. to open from the `S` / `P` / `A` / `L` shortcuts. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Where focus goes on close instead of the trigger (the selected row of a list); `null` means the trigger after all. */
  returnFocusTo?: () => HTMLElement | null;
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

function matches(item: Pick<PickerItem, 'label' | 'keywords'>, query: string) {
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

const toOption = (item: PickerItem): PickerOption => ({
  value: item.value,
  label: item.label,
  leading: item.leading,
  keywords: item.keywords,
  disabled: item.disabled,
  shortcut: item.shortcut && <ShortcutKeys shortcut={item.shortcut} aria-hidden />,
});

/**
 * Makes the checked option the active one: Lurt's picker always starts on the first row, but the arrows should step
 * from the value the issue has now. The list takes its active row from the pointer, so this is a pointer move over it.
 */
function startOnChecked(popup: HTMLElement | null) {
  const checked = popup?.querySelector<HTMLElement>('[role="option"][aria-selected="true"]:not([data-disabled])');
  if (!checked) return;
  checked.scrollIntoView?.({ block: 'nearest' });
  checked.dispatchEvent(new MouseEvent('mousemove', { bubbles: true }));
}

/**
 * Another picker took the focus while this one was leaving (its chip was clicked, or its shortcut pressed, within the
 * exit). Giving the focus back to this one's button now would pull it out of that picker, and `Esc` would then go to
 * the dialog behind.
 */
function focusMovedOn(popup: HTMLElement | null) {
  const holder = document.activeElement?.closest('[data-picker]');
  return Boolean(holder) && holder !== popup;
}

/**
 * `picker` (components.md, accessibility.md "Pickers"): Lurt's searchable list on a popover. Typing narrows the list,
 * whose rows fold away and back, and makes the first match active; `↑` / `↓` move, `Enter` picks, `Esc` closes and
 * returns focus to the trigger, `Tab` stays inside. On a phone it is a sheet from the bottom edge.
 *
 * Focus stays in the filter input (`role="combobox"`); the active option is announced through
 * `aria-activedescendant`. Single pickers close on pick, `multiple` toggles checks and stays open.
 * With `create`, a query that matches nothing offers the create row instead of "No results".
 * Screens use this component, never Lurt's or Base UI's directly.
 */
export function Picker(props: PickerProps) {
  const { trigger, label, placeholder = 'Filter…', items, create, search, footnote, returnFocusTo, disabled } = props;
  const popupRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLElement>(null);
  const button = trigger as ReactElement<{ disabled?: boolean; ref?: Ref<HTMLElement> }>;
  const ownRef = button.props.ref;
  const buttonRef = useCallback(
    (element: HTMLElement | null) => {
      triggerRef.current = element;
      if (typeof ownRef === 'function') return ownRef(element);
      if (ownRef) ownRef.current = element;
    },
    [ownRef],
  );
  const [query, setQuery] = useState('');

  const trimmed = query.trim();
  const searched = search && trimmed !== '' ? toSections(search(trimmed)) : null;
  const options = (searched ?? toSections(items)).flatMap<PickerOption | PickerOptionGroup>((section) =>
    section.label ? [{ label: section.label, options: section.items.map(toOption) }] : section.items.map(toOption),
  );

  const shared = {
    // One width for every picker, that of the calendar: the longest rows ("End of this week · Jan 1, 2027") and the due
    // date's placeholder stay on one line. The phone sheet is full width either way.
    className: 'w-78',
    label,
    options,
    // What `search` found is already the answer to the query.
    filter: searched ? null : (option: PickerOption, text: string) => matches(option, text),
    trigger: cloneElement(button, { ref: buttonRef, ...(disabled && { disabled: true }) }),
    open: disabled ? false : props.open,
    onOpenChange: props.onOpenChange,
    query,
    onQueryChange: setQuery,
    searchPlaceholder: placeholder,
    onCreate: create && ((text: string) => create.onCreate(text)),
    createLabel: create?.label,
    createUnavailable: create?.unavailable,
    footnote,
    sheetOnPhones: true,
    ref: popupRef,
    // The popover keeps focus until `Esc` or a pick (accessibility.md); Base UI would close it on `Tab`.
    onKeyDownCapture: (event: KeyboardEvent) => {
      if (event.key === 'Tab') event.preventDefault();
    },
    // Opened by touch the filter does not take focus, or the keyboard would cover the options; a key or a mouse does it.
    initialFocus: (openType: string) => {
      if (!props.multiple) startOnChecked(popupRef.current);
      return openType === 'touch' ? popupRef.current : true;
    },
    // Back on the button that opened it, also when a key opened it from somewhere else on the page.
    finalFocus: () => (focusMovedOn(popupRef.current) ? false : (returnFocusTo?.() ?? triggerRef.current ?? true)),
  };

  return props.multiple ? (
    <LurtPicker
      {...shared}
      multiple
      value={props.value}
      defaultValue={props.defaultValue}
      onValueChange={(next: string[]) => {
        // The next label is typed from the start.
        setQuery('');
        props.onValueChange?.(next);
      }}
    />
  ) : (
    <LurtPicker {...shared} value={props.value} defaultValue={props.defaultValue} onValueChange={props.onValueChange} />
  );
}

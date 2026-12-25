'use client';

import { IconFilter2 } from '@tabler/icons-react';
import { notificationTypeSchema } from '@thrustq/shared';
import {
  INBOX_FIELD_NAMES,
  INBOX_FILTER_FIELDS,
  INBOX_TYPE_NAMES,
  type InboxFilterField,
  type InboxFilters,
  isInboxFiltering,
  NO_INBOX_FILTERS,
  toggleInboxValue,
} from '../lib/inbox/filters';
import { NOTIFICATION_TYPES } from '../lib/notification/preferences';
import type { InboxFilterOptions } from '../lib/store/inbox';
import { contentId } from './app-shell';
import { Button } from './button';
import { FilterChip } from './filter-chip';
import { FilterToggleLabel, filterToggleClass } from './filter-toggle-look';
import { DropdownMenu, type MenuSection } from './menu';

type Props = {
  filters: InboxFilters;
  options: InboxFilterOptions;
  onChange: (next: InboxFilters) => void;
};

type Value = { id: string; name: string };

const typeValues: readonly Value[] = NOTIFICATION_TYPES.map((type) => ({ id: type, name: INBOX_TYPE_NAMES[type] }));

const valuesOf = (field: InboxFilterField, options: InboxFilterOptions): readonly Value[] =>
  field === 'type' ? typeValues : options[field];

/** A value the Inbox no longer has (its project, say) is still named, so its chip can be taken off. */
function nameOf(field: InboxFilterField, value: string, options: InboxFilterOptions): string {
  const type = field === 'type' ? notificationTypeSchema.safeParse(value) : undefined;
  if (type?.success) return INBOX_TYPE_NAMES[type.data];
  return valuesOf(field, options).find((entry) => entry.id === value)?.name ?? 'Unknown';
}

/** The header's "Filter" of the Inbox (#704): a submenu per field, then the two switches. */
export function InboxFilterMenu({ filters, options, onChange }: Props) {
  const sections: MenuSection[] = [
    {
      id: 'fields',
      items: INBOX_FILTER_FIELDS.map((field) => {
        const values = valuesOf(field, options);
        return {
          id: field,
          label: INBOX_FIELD_NAMES[field],
          disabled: values.length === 0,
          submenu: values.map(({ id, name }) => ({
            id,
            label: name,
            checked: filters[field].includes(id),
            onSelect: () => onChange(toggleInboxValue(filters, field, id)),
          })),
        };
      }),
    },
    {
      id: 'switches',
      items: [
        {
          id: 'unread',
          label: 'Unread only',
          checked: filters.unreadOnly,
          onSelect: () => onChange({ ...filters, unreadOnly: !filters.unreadOnly }),
        },
        {
          id: 'snoozed',
          label: 'Show snoozed',
          checked: filters.showSnoozed,
          onSelect: () => onChange({ ...filters, showSnoozed: !filters.showSnoozed }),
        },
      ],
    },
  ];
  const count =
    INBOX_FILTER_FIELDS.reduce((sum, field) => sum + filters[field].length, 0) +
    Number(filters.unreadOnly) +
    Number(filters.showSnoozed);
  return (
    <DropdownMenu
      // The "Filter" of the other toolbars, here opening a menu.
      trigger={
        <Button
          icon={IconFilter2}
          className={filterToggleClass(isInboxFiltering(filters), count)}
          aria-label="Filter notifications"
          aria-description={count > 0 ? `${count} selected` : undefined}
          aria-haspopup="menu"
        >
          <FilterToggleLabel count={count} />
        </Button>
      }
      align="end"
      items={sections}
    />
  );
}

/** The set filters as chips over the list, each with its ×. Nothing while there is none. */
export function InboxFilterBar({ filters, options, onChange }: Props) {
  if (!isInboxFiltering(filters)) return null;
  // As the issue lists' filter bar: focus goes to the next chip's ×, or the one before, then to the page.
  const remove = (chip: EventTarget, next: InboxFilters) => {
    const all = () => [...document.querySelectorAll<HTMLElement>('[data-inbox-filters] button[aria-label^="Remove"]')];
    const index = all().indexOf(chip as HTMLElement);
    onChange(next);
    // The bar is drawn again, and may move between the list and "no results": look it up after that.
    requestAnimationFrame(() => {
      const left = all();
      (left[Math.min(Math.max(index, 0), left.length - 1)] ?? document.getElementById(contentId))?.focus();
    });
  };
  return (
    <div data-inbox-filters className="flex flex-wrap items-center gap-6 px-16 py-6">
      {INBOX_FILTER_FIELDS.flatMap((field) =>
        filters[field].map((value) => (
          <FilterChip
            key={`${field}:${value}`}
            field={INBOX_FIELD_NAMES[field]}
            value={nameOf(field, value, options)}
            onRemove={(event) => remove(event.currentTarget, toggleInboxValue(filters, field, value))}
          />
        )),
      )}
      {filters.unreadOnly && (
        <FilterChip
          field="Show"
          value="Unread only"
          onRemove={(event) => remove(event.currentTarget, { ...filters, unreadOnly: false })}
        />
      )}
      {filters.showSnoozed && (
        <FilterChip
          field="Show"
          value="Snoozed"
          onRemove={(event) => remove(event.currentTarget, { ...filters, showSnoozed: false })}
        />
      )}
      {/* As the issue lists' filter bar: at the right end. */}
      <Button
        variant="text"
        size="small"
        className="ml-auto"
        onClick={(event) => remove(event.currentTarget, NO_INBOX_FILTERS)}
      >
        Clear filters
      </Button>
    </div>
  );
}

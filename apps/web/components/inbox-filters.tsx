'use client';

import { IconFilter } from '@tabler/icons-react';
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
import { FilterChip } from './filter-chip';
import { IconButton } from './icon-button';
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
  return (
    <DropdownMenu
      // A real 44 px on phones: the 44 px hit area of a smaller button at the header's edge scrolls the page sideways.
      trigger={<IconButton icon={IconFilter} label="Filter notifications" size="small" className="max-md:size-44" />}
      align="end"
      items={sections}
    />
  );
}

/** The set filters as chips over the list, each with its ×. Nothing while there is none. */
export function InboxFilterBar({ filters, options, onChange }: Props) {
  if (!isInboxFiltering(filters)) return null;
  return (
    <div className="flex flex-wrap items-center gap-8 px-12 py-8">
      {INBOX_FILTER_FIELDS.flatMap((field) =>
        filters[field].map((value) => (
          <FilterChip
            key={`${field}:${value}`}
            field={INBOX_FIELD_NAMES[field]}
            value={nameOf(field, value, options)}
            onRemove={() => onChange(toggleInboxValue(filters, field, value))}
          />
        )),
      )}
      {filters.unreadOnly && (
        <FilterChip field="Show" value="Unread only" onRemove={() => onChange({ ...filters, unreadOnly: false })} />
      )}
      {filters.showSnoozed && (
        <FilterChip field="Show" value="Snoozed" onRemove={() => onChange({ ...filters, showSnoozed: false })} />
      )}
      <button
        type="button"
        className="touch-target text-small-medium text-text-tertiary hover:text-text-primary"
        onClick={() => onChange(NO_INBOX_FILTERS)}
      >
        Clear
      </button>
    </div>
  );
}

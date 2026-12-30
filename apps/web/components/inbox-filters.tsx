'use client';

import { notificationTypeSchema } from '@thrustq/shared';
import { useMemo } from 'react';
import {
  INBOX_FIELD_NAMES,
  INBOX_FILTER_FIELDS,
  INBOX_TYPE_NAMES,
  type InboxFilterField,
  type InboxFilters,
  NO_INBOX_FILTERS,
  toggleInboxValue,
} from '../lib/inbox/filters';
import { NOTIFICATION_TYPES } from '../lib/notification/preferences';
import type { InboxFilterOptions } from '../lib/store/inbox';
import { FilterChipsBar } from './filter-chips-bar';
import { FilterMenuButton } from './filter-menu-button';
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

/** The header's "Filter" of the Inbox (#704): a submenu per field, then the three switches. */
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
        {
          id: 'archived',
          label: 'Show archived',
          checked: filters.showArchived,
          onSelect: () => onChange({ ...filters, showArchived: !filters.showArchived }),
        },
      ],
    },
  ];
  return <DropdownMenu trigger={<FilterMenuButton label="Filter notifications" />} align="end" items={sections} />;
}

/** The set filters as chips over the list, each with its ×. Nothing while there is none. */
export function InboxFilterBar({ filters, options, onChange }: Props) {
  const chips = useMemo(
    () => [
      ...INBOX_FILTER_FIELDS.flatMap((field) =>
        filters[field].map((value) => ({
          key: `${field}:${value}`,
          field: INBOX_FIELD_NAMES[field],
          value: nameOf(field, value, options),
          onRemove: () => onChange(toggleInboxValue(filters, field, value)),
        })),
      ),
      ...(filters.unreadOnly
        ? [
            {
              key: 'unread',
              field: 'Show',
              value: 'Unread only',
              onRemove: () => onChange({ ...filters, unreadOnly: false }),
            },
          ]
        : []),
      ...(filters.showSnoozed
        ? [
            {
              key: 'snoozed',
              field: 'Show',
              value: 'Snoozed',
              onRemove: () => onChange({ ...filters, showSnoozed: false }),
            },
          ]
        : []),
      ...(filters.showArchived
        ? [
            {
              key: 'archived',
              field: 'Show',
              value: 'Archived',
              onRemove: () => onChange({ ...filters, showArchived: false }),
            },
          ]
        : []),
    ],
    [filters, options, onChange],
  );
  return <FilterChipsBar chips={chips} onClear={() => onChange(NO_INBOX_FILTERS)} />;
}

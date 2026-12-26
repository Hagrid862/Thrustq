'use client';

import {
  IconAlarm,
  IconBell,
  IconFilter2,
  IconMail,
  IconStack2,
  IconUser,
  IconUsers,
  type Icon as TablerIcon,
} from '@tabler/icons-react';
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
import { Button } from './button';
import { FilterChipRow, type RowChip } from './filter-chip-row';
import { FilterToggleLabel, filterToggleClass } from './filter-toggle-look';
import { DropdownMenu, type MenuSection } from './menu';

type Props = {
  filters: InboxFilters;
  options: InboxFilterOptions;
  onChange: (next: InboxFilters) => void;
};

type Value = { id: string; name: string };

const FIELD_ICONS: Record<InboxFilterField, TablerIcon> = {
  type: IconBell,
  from: IconUser,
  team: IconUsers,
  project: IconStack2,
};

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
          icon: FIELD_ICONS[field],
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
          icon: IconMail,
          checked: filters.unreadOnly,
          onSelect: () => onChange({ ...filters, unreadOnly: !filters.unreadOnly }),
        },
        {
          id: 'snoozed',
          label: 'Show snoozed',
          icon: IconAlarm,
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
      label="Filter"
      // The "Filter" of the other toolbars, here opening a menu.
      trigger={
        <Button
          variant="text"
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
  const chips: RowChip[] = INBOX_FILTER_FIELDS.flatMap((field) =>
    filters[field].map((value) => ({
      key: `${field}:${value}`,
      field: INBOX_FIELD_NAMES[field],
      value: nameOf(field, value, options),
      onRemove: () => onChange(toggleInboxValue(filters, field, value)),
    })),
  );
  if (filters.unreadOnly) {
    chips.push({
      key: 'unread',
      field: 'Show',
      value: 'Unread only',
      onRemove: () => onChange({ ...filters, unreadOnly: false }),
    });
  }
  if (filters.showSnoozed) {
    chips.push({
      key: 'snoozed',
      field: 'Show',
      value: 'Snoozed',
      onRemove: () => onChange({ ...filters, showSnoozed: false }),
    });
  }
  return <FilterChipRow chips={chips} onClear={() => onChange(NO_INBOX_FILTERS)} inset />;
}

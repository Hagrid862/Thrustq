'use client';

import {
  IconActivity,
  IconArchive,
  IconArrowsSort,
  IconCircleDashed,
  IconFilter2,
  IconUser,
  IconUsers,
  type Icon as TablerIcon,
} from '@tabler/icons-react';
import { healthNames } from '../lib/project/health';
import { NO_FILTERS, type ProjectListFilters, type ProjectSort, type ProjectSortKey } from '../lib/project/list';
import { PROJECT_HEALTHS, PROJECT_STATUSES, projectStatusNames } from '../lib/project/status';
import { Button } from './button';
import { FilterChipRow, type RowChip } from './filter-chip-row';
import { FilterToggleLabel, filterToggleClass } from './filter-toggle-look';
import { DropdownMenu, type MenuSection } from './menu';

type Value = { id: string; name: string };

export type ProjectFilterOptions = {
  teams: readonly Value[];
  leads: readonly Value[];
};

type Field = 'status' | 'health' | 'teamId' | 'leadId';

const FIELDS: readonly { key: Field; name: string; icon: TablerIcon }[] = [
  { key: 'status', name: 'Status', icon: IconCircleDashed },
  { key: 'health', name: 'Health', icon: IconActivity },
  { key: 'teamId', name: 'Team', icon: IconUsers },
  { key: 'leadId', name: 'Lead', icon: IconUser },
];

function valuesOf(field: Field, options: ProjectFilterOptions): readonly Value[] {
  if (field === 'status') return PROJECT_STATUSES.map((id) => ({ id, name: projectStatusNames[id] }));
  if (field === 'health') {
    return [...PROJECT_HEALTHS.map((id) => ({ id, name: healthNames[id] })), { id: 'none', name: 'No updates' }];
  }
  if (field === 'teamId') return options.teams;
  return [{ id: 'none', name: 'No lead' }, ...options.leads];
}

const countOf = (filters: ProjectListFilters) =>
  FIELDS.filter(({ key }) => filters[key] !== '').length + Number(filters.archived);

type Props = {
  filters: ProjectListFilters;
  options: ProjectFilterOptions;
  onChange: (change: Partial<ProjectListFilters>) => void;
};

/**
 * The header's "Filter" of the projects page: a submenu per field (one value each; picking it again takes it off), then
 * "Show archived". A phone list has no column headings to sort by, so there `sorting` adds the order to the menu.
 */
export function ProjectFilterMenu({
  filters,
  options,
  onChange,
  sorting,
}: Props & {
  sorting?: {
    sort: ProjectSort;
    columns: readonly { key: ProjectSortKey; label: string }[];
    onSort: (key: ProjectSortKey) => void;
  };
}) {
  const sections: MenuSection[] = [
    {
      id: 'fields',
      items: FIELDS.map(({ key, name, icon }) => ({
        id: key,
        label: name,
        icon,
        submenu: valuesOf(key, options).map((value) => ({
          id: value.id,
          label: value.name,
          checked: filters[key] === value.id,
          exclusive: true,
          onSelect: () => onChange({ [key]: filters[key] === value.id ? '' : value.id }),
        })),
      })),
    },
    {
      id: 'switches',
      items: [
        {
          id: 'archived',
          label: 'Show archived',
          icon: IconArchive,
          checked: filters.archived,
          onSelect: () => onChange({ archived: !filters.archived }),
        },
      ],
    },
  ];
  if (sorting) {
    sections.push({
      id: 'sort',
      items: [
        {
          id: 'sort',
          label: 'Sort by',
          icon: IconArrowsSort,
          submenu: sorting.columns.map((column) => ({
            id: column.key,
            label: column.label,
            checked: sorting.sort.key === column.key,
            exclusive: true,
            onSelect: () => sorting.onSort(column.key),
          })),
        },
      ],
    });
  }
  const count = countOf(filters);
  return (
    <DropdownMenu
      trigger={
        <Button
          variant="text"
          icon={IconFilter2}
          className={filterToggleClass(count > 0, count)}
          aria-label="Filter projects"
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

/** The set filters as chips over the list. */
export function ProjectFilterBar({ filters, options, onChange }: Props) {
  const chips: RowChip[] = FIELDS.filter(({ key }) => filters[key] !== '').map(({ key, name }) => ({
    key,
    field: name,
    value: valuesOf(key, options).find((value) => value.id === filters[key])?.name ?? 'Unknown',
    onRemove: () => onChange({ [key]: '' }),
  }));
  if (filters.archived) {
    chips.push({ key: 'archived', field: 'Show', value: 'Archived', onRemove: () => onChange({ archived: false }) });
  }
  return <FilterChipRow chips={chips} onClear={() => onChange(NO_FILTERS)} />;
}

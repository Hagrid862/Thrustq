'use client';

import { Presence } from '@lurtia/lurt';
import { useMemo, useState } from 'react';
import { Appear } from '../../../../components/appear';
import { Button } from '../../../../components/button';
import { FilterChip } from '../../../../components/filter-chip';
import { FilterChipsBar } from '../../../../components/filter-chips-bar';
import { useEverPresent } from '../../../../lib/use-ever-present';
import { Row, Specimen } from '../specimen';

const initial = [
  { field: 'Status', operator: ':', value: 'Todo, In Progress' },
  { field: 'Priority', operator: ':', value: 'Urgent' },
  { field: 'Label', operator: 'is not', value: 'Bug' },
];

const keyOf = (filter: (typeof initial)[number]) => filter.field;

/** Single chips: each comes and goes on its own, as in the issue lists' filter bar. */
function Chips() {
  const [filters, setFilters] = useState(initial);
  const entries = useEverPresent(filters, keyOf);

  return (
    <Row label="filter">
      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
        {entries.map(({ key, item: filter, present, added }) => (
          <Presence key={key} present={present} appear={added}>
            <span className="flex max-w-full min-w-0 motion-item [--collapse-gap:--spacing(1.5)]">
              <span className="flex">
                <FilterChip
                  field={filter.field}
                  operator={filter.operator}
                  value={filter.value}
                  onRemove={() => setFilters((current) => current.filter((other) => other.field !== filter.field))}
                />
              </span>
            </span>
          </Presence>
        ))}
        <Appear>
          {filters.length < initial.length && (
            <span className="flex motion-item">
              <Button variant="text" size="small" onClick={() => setFilters(initial)}>
                Reset
              </Button>
            </span>
          )}
        </Appear>
      </div>
    </Row>
  );
}

/** The bar over the Inbox and the projects page. */
function Bar() {
  const [fields, setFields] = useState(() => initial.map(keyOf));
  const chips = useMemo(
    () =>
      initial
        .filter((filter) => fields.includes(filter.field))
        .map(({ field, value }) => ({
          key: field,
          field,
          value,
          onRemove: () => setFields((current) => current.filter((other) => other !== field)),
        })),
    [fields],
  );

  return (
    <>
      <Row label="bar">
        <Button size="small" onClick={() => setFields(initial.map(keyOf))}>
          Set the filters
        </Button>
      </Row>
      <FilterChipsBar chips={chips} onClear={() => setFields([])} />
    </>
  );
}

export default function FilterChipSection() {
  return (
    <Specimen title="Filter chip">
      <Chips />
      <Row label="add">
        <FilterChip kind="add" />
      </Row>
      <Row label="overflow">
        <FilterChip kind="overflow" count={2} />
      </Row>
      <Bar />
    </Specimen>
  );
}

'use client';

import { useState } from 'react';
import { Button } from '../../../../components/button';
import { FilterChip } from '../../../../components/filter-chip';
import { Row, Specimen } from '../specimen';

const initial = [
  { field: 'Status', value: 'Todo, In Progress' },
  { field: 'Priority', value: 'Urgent' },
  { field: 'Label', value: 'Bug' },
];

export default function FilterChipSection() {
  const [filters, setFilters] = useState(initial);

  return (
    <Specimen title="Filter chip">
      <Row label="filter">
        {filters.map(({ field, value }) => (
          <FilterChip
            key={field}
            field={field}
            value={value}
            onRemove={() => setFilters((current) => current.filter((filter) => filter.field !== field))}
          />
        ))}
        {filters.length < initial.length && (
          <Button variant="text" size="small" onClick={() => setFilters(initial)}>
            Reset
          </Button>
        )}
      </Row>
      <Row label="add">
        <FilterChip kind="add" />
      </Row>
      <Row label="overflow">
        <FilterChip kind="overflow" count={2} />
      </Row>
    </Specimen>
  );
}

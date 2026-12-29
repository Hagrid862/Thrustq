'use client';

import { useState } from 'react';
import { DropdownSelect, NONE } from '../../../../components/dropdown-select';
import { Field } from '../../../../components/field';
import { Row, Specimen } from '../specimen';

const width = 'w-sidebar max-w-full';

const owners = [
  { value: NONE, label: 'No owner' },
  { value: 'ana', label: 'Ana Kowalska' },
  { value: 'ben', label: 'Ben Lee' },
];

export default function SelectSection() {
  const [owner, setOwner] = useState('ana');
  const [added, setAdded] = useState<string | null>(null);

  return (
    <Specimen title="Select">
      <Row label="small, with a search">
        <DropdownSelect
          aria-label="Owner, small"
          size="sm"
          searchable
          searchPlaceholder="Find a person…"
          value={owner}
          onValueChange={setOwner}
          options={owners}
          className={width}
        />
      </Row>
      <Row label="dropdown">
        <Field label="Owner" className={width}>
          <DropdownSelect value={owner} onValueChange={setOwner} options={owners} />
        </Field>
        <Field label="Owner, none picked" className={width}>
          <DropdownSelect
            value={added}
            onValueChange={setAdded}
            options={owners.slice(1)}
            placeholder="Choose a person…"
          />
        </Field>
        <Field label="Owner, disabled" disabled className={width}>
          <DropdownSelect value={owner} onValueChange={setOwner} options={owners} disabled />
        </Field>
      </Row>
    </Specimen>
  );
}

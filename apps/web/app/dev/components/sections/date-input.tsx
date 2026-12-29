'use client';

import { useState } from 'react';
import { DateInput } from '../../../../components/date-input';
import { Field } from '../../../../components/field';
import { Row, Specimen } from '../specimen';

const width = 'w-sidebar max-w-full';

export default function DateInputSection() {
  const [date, setDate] = useState<Date | null>(() => new Date(2026, 11, 31));

  return (
    <Specimen title="Date input">
      <Row label="default">
        <Field label="Due date" hint="Type it or pick a day" className={width}>
          <DateInput value={date} onValueChange={setDate} />
        </Field>
        <Field label="Due date, disabled" disabled className={width}>
          <DateInput value={date} disabled />
        </Field>
      </Row>
    </Specimen>
  );
}

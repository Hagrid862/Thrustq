'use client';

import { IconAt } from '@tabler/icons-react';
import { TextInput } from '../../../../components/text-input';
import { Row, Specimen } from '../specimen';

const width = 'w-sidebar max-w-full';

export default function TextInputSection() {
  return (
    <Specimen title="Text input">
      <Row label="text">
        <TextInput aria-label="Issue title" placeholder="Issue title" className={width} />
        <TextInput aria-label="Issue title, filled" defaultValue="Fix the login redirect" className={width} />
        <TextInput type="email" aria-label="Email" placeholder="you@example.com" icon={IconAt} className={width} />
      </Row>
      <Row label="search">
        <TextInput type="search" aria-label="Search issues" shortcut="search" className={width} />
        <TextInput type="search" aria-label="Search issues, filled" defaultValue="login" className={width} />
      </Row>
      <Row label="error">
        <TextInput aria-label="Team key, invalid" aria-invalid defaultValue="W" className={width} />
      </Row>
      <Row label="disabled">
        <TextInput aria-label="Issue title, disabled" placeholder="Issue title" disabled className={width} />
        <TextInput type="search" aria-label="Search issues, disabled" shortcut="search" disabled className={width} />
      </Row>
    </Specimen>
  );
}

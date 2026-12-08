'use client';

import { IconLayoutKanban, IconList, IconLock, IconWorld } from '@tabler/icons-react';
import { useState } from 'react';
import { SegmentedControl } from '../../../../components/segmented-control';
import { Row, Specimen } from '../specimen';

const views = [
  { value: 'list', label: 'List', icon: IconList },
  { value: 'board', label: 'Board', icon: IconLayoutKanban },
] as const;

const access = [
  { value: 'public', label: 'Public', icon: IconWorld },
  { value: 'private', label: 'Private', icon: IconLock },
] as const;

const three = [
  { value: 'first', label: 'First' },
  { value: 'second', label: 'Second' },
  { value: 'third', label: 'Third' },
] as const;

export default function SegmentedControlSection() {
  const [view, setView] = useState<(typeof views)[number]['value']>('list');
  const [iconView, setIconView] = useState<(typeof views)[number]['value']>('board');
  const [visibility, setVisibility] = useState<(typeof access)[number]['value']>('public');
  const [step, setStep] = useState<(typeof three)[number]['value']>('second');

  return (
    <Specimen title="Segmented control">
      <Row label="icon-label">
        <SegmentedControl label="View" options={views} value={view} onValueChange={setView} />
        <SegmentedControl label="Access" options={access} value={visibility} onValueChange={setVisibility} />
      </Row>
      <Row label="icon-only">
        <SegmentedControl label="View" options={views} value={iconView} onValueChange={setIconView} iconOnly />
      </Row>
      <Row label="3 segments">
        <SegmentedControl label="Example" options={three} value={step} onValueChange={setStep} />
      </Row>
    </Specimen>
  );
}

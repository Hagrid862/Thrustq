'use client';

import { IconUser } from '@tabler/icons-react';
import type { IssuePriority, IssueStatus } from '@thrustq/shared';
import { useState } from 'react';
import { Avatar } from '../../../../components/avatar';
import { Button } from '../../../../components/button';
import { Icon } from '../../../../components/icon';
import { Picker, type PickerItem, type PickerSection } from '../../../../components/picker';
import { PriorityIcon, priorityNames } from '../../../../components/priority-icon';
import { StatusIcon, statusNames } from '../../../../components/status-icon';
import { cx } from '../../../../lib/cx';
import { NEEDS_CONNECTION_TEXT } from '../../../../lib/sync/connection-guard';
import { Row, Specimen } from '../specimen';

const statusOrder: IssueStatus[] = ['backlog', 'todo', 'in_progress', 'in_review', 'done', 'canceled'];
const priorityOrder: IssuePriority[] = ['urgent', 'high', 'medium', 'low', 'none'];

const statuses: PickerItem[] = statusOrder.map((status) => ({
  value: status,
  label: statusNames[status],
  leading: <StatusIcon status={status} />,
}));

const priorities: PickerItem[] = priorityOrder.map((priority) => ({
  value: priority,
  label: priorityNames[priority],
  leading: <PriorityIcon priority={priority} />,
}));

const people: PickerSection[] = [
  {
    id: 'me',
    items: [{ value: 'me', label: 'Assign to me', shortcut: 'issue.assign-to-me', leading: <Icon as={IconUser} /> }],
  },
  { id: 'none', items: [{ value: 'none', label: 'Unassigned', leading: <Icon as={IconUser} /> }] },
  {
    id: 'people',
    items: [
      { name: 'Ana Kowalska', id: 'ana' },
      { name: 'Ben Lee', id: 'ben' },
      { name: 'Chidi Okafor', id: 'chidi' },
    ].map(({ name, id }) => ({
      value: id,
      label: name,
      keywords: [`${id}@example.com`],
      leading: <Avatar name={name} userId={id} size={16} />,
    })),
  },
];

const labelDot = (color: string) => <span className={cx('size-8 rounded-full', color)} />;

const initialLabels: PickerItem[] = [
  { value: 'bug', label: 'Bug', leading: labelDot('bg-label-red') },
  { value: 'feature', label: 'Feature', leading: labelDot('bg-label-blue') },
  { value: 'docs', label: 'Docs', leading: labelDot('bg-label-purple') },
  { value: 'design', label: 'Design', leading: labelDot('bg-label-orange') },
];

function StatusPicker() {
  const [value, setValue] = useState<string | null>('todo');
  const current = statuses.find((item) => item.value === value);
  return (
    <Picker
      label="Change status"
      placeholder="Change status…"
      items={statuses}
      value={value}
      onValueChange={setValue}
      trigger={<Button size="small">{current?.label ?? 'Status'}</Button>}
    />
  );
}

function LabelsPicker({ offline = false }: { offline?: boolean }) {
  const [items, setItems] = useState(initialLabels);
  const [value, setValue] = useState<string[]>(['bug']);
  return (
    <Picker
      multiple
      label="Change labels"
      placeholder="Change labels…"
      items={items}
      value={value}
      onValueChange={setValue}
      create={{
        label: (query) => `Create label “${query}”`,
        onCreate: (query) => {
          const id = query.toLowerCase();
          setItems((current) => [...current, { value: id, label: query, leading: labelDot('bg-label-green') }]);
          setValue((current) => [...current, id]);
        },
        unavailable: offline ? NEEDS_CONNECTION_TEXT : undefined,
      }}
      trigger={<Button size="small">{offline ? 'Labels (offline)' : `Labels (${value.length})`}</Button>}
    />
  );
}

export default function PickerSpecimen() {
  return (
    <Specimen title="Picker">
      <Row label="single">
        <StatusPicker />
        <Picker
          label="Change priority"
          placeholder="Change priority…"
          items={priorities}
          defaultValue="none"
          trigger={<Button size="small">Priority</Button>}
        />
        <Picker
          label="Assign to"
          placeholder="Assign to…"
          items={people}
          defaultValue="none"
          trigger={<Button size="small">Assignee</Button>}
        />
      </Row>
      <Row label="multiple, create">
        <LabelsPicker />
        <LabelsPicker offline />
      </Row>
      <Row label="disabled">
        <Picker label="Change status" items={statuses} disabled trigger={<Button size="small">Status</Button>} />
      </Row>
    </Specimen>
  );
}

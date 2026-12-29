import { IconPlus } from '@tabler/icons-react';
import { Avatar } from '../../../../components/avatar';
import { IconButton } from '../../../../components/icon-button';
import { ListHeading, listRow } from '../../../../components/list-heading';
import { cx } from '../../../../lib/cx';
import { Specimen } from '../specimen';

const people = [
  { id: 'ana', name: 'Ana Kowalska', role: 'Owner' },
  { id: 'ben', name: 'Ben Lee', role: 'Member' },
];

export default function ListHeadingSection() {
  return (
    <Specimen title="List heading and rows">
      <div className="flex flex-col gap-1">
        <ListHeading title="Members" count={people.length}>
          <span className="ml-auto flex">
            <IconButton icon={IconPlus} label="Invite people" size="small" />
          </span>
        </ListHeading>
        <ul className="flex flex-col">
          {people.map((person) => (
            <li key={person.id} className={cx(listRow, 'h-row max-md:h-11')}>
              <Avatar name={person.name} userId={person.id} size={20} />
              <span className="min-w-0 flex-1 truncate text-text-primary">{person.name}</span>
              <span className="text-small text-text-tertiary">{person.role}</span>
            </li>
          ))}
        </ul>
      </div>
    </Specimen>
  );
}

'use client';

/**
 * The property rows of a project's overview and an initiative's page (#696, #709): a choice, a person, a date and the
 * icon, each a quiet value that opens its picker, as on the issue page.
 */
import { IconCalendar, IconUser } from '@tabler/icons-react';
import type { LabelColor, ProjectIcon, SyncRow } from '@thrustq/shared';
import type { ReactNode } from 'react';
import { dueLabel } from '../lib/board/format-due';
import { personLabel } from '../lib/store';
import { AppearancePicker, colorName } from './appearance-picker';
import { Avatar } from './avatar';
import { DateChoice } from './date-picker';
import { Icon } from './icon';
import { Picker, type PickerItem, type PickerSection } from './picker';
import { ProjectGlyph, projectIcons } from './project-icon';
import { PhonePrefix, PropertyRow, ValueButton } from './property-list';

export type Choice<T extends string> = {
  value: T;
  label: string;
  leading?: ReactNode;
  /** The choice that stands for nothing ("No parent initiative"). */
  muted?: boolean;
};

export function ChoiceRow<T extends string>({
  name,
  value,
  choices,
  onChange,
  disabled,
  label,
}: {
  name: string;
  /** The picker's name, where "Change {name}" doesn't read. */
  label?: string;
  value: T;
  choices: readonly Choice<T>[];
  onChange: (value: T) => void;
  disabled?: boolean;
}) {
  const current = choices.find((choice) => choice.value === value);
  const text = current?.label ?? value;
  return (
    <PropertyRow name={name}>
      <Picker
        label={label ?? `Change ${name.toLowerCase()}`}
        items={choices}
        value={value}
        onValueChange={(next) => next !== null && onChange(next as T)}
        disabled={disabled}
        trigger={
          <ValueButton name={name} text={text} muted={current?.muted}>
            {current?.leading}
            <span className="truncate">{text}</span>
          </ValueButton>
        }
      />
    </PropertyRow>
  );
}

const NOBODY = 'none';

type Person = Pick<SyncRow<'user'>, 'id' | 'name' | 'email'>;

const personItem = (user: Person): PickerItem => {
  const name = personLabel(user);
  return {
    value: user.id,
    label: name,
    keywords: [user.email],
    leading: <Avatar name={name} userId={user.id} size={16} />,
  };
};

/** "No lead", then the people. */
export function personSections(people: readonly Person[], nobody: string): PickerSection[] {
  return [
    { id: 'none', items: [{ value: NOBODY, label: nobody, leading: <Icon as={IconUser} /> }] },
    { id: 'people', items: people.map(personItem) },
  ];
}

export const personOfValue = (value: string) => (value === NOBODY ? null : value);
export const valueOfPerson = (userId: string | null) => userId ?? NOBODY;

export function PersonRow({
  name,
  person,
  people,
  value,
  nobody,
  onChange,
  disabled,
}: {
  name: string;
  /** Who `value` is, once their row is on the device. */
  person: Person | undefined;
  /** Who can be picked. A person held who is not among them is still listed. */
  people: readonly Person[];
  value: string | null;
  nobody: string;
  onChange: (userId: string | null) => void;
  disabled?: boolean;
}) {
  const listed = person && !people.some((user) => user.id === person.id) ? [person, ...people] : people;
  const text = person ? personLabel(person) : nobody;
  return (
    <PropertyRow name={name}>
      <Picker
        label={`Change ${name.toLowerCase()}`}
        items={personSections(listed, nobody)}
        value={valueOfPerson(value)}
        onValueChange={(next) => next !== null && onChange(personOfValue(next))}
        disabled={disabled}
        trigger={
          <ValueButton name={name} text={text} muted={!person}>
            {person ? <Avatar name={text} userId={person.id} size={16} /> : <Icon as={IconUser} />}
            <span className="truncate">{text}</span>
          </ValueButton>
        }
      />
    </PropertyRow>
  );
}

export function DateRow({
  name,
  short,
  value,
  onChange,
  disabled,
}: {
  /** "Target date". */
  name: string;
  /** What tells it from the other dates on a phone: "Target". */
  short: string;
  value: string | null;
  onChange: (date: string | null) => void;
  disabled?: boolean;
}) {
  const none = `No ${name.toLowerCase()}`;
  const text = value ? dueLabel(value) : none;
  return (
    <PropertyRow name={name}>
      <DateChoice
        label={`Set ${name.toLowerCase()}`}
        value={value}
        onPick={onChange}
        clearLabel={none}
        disabled={disabled}
        trigger={
          <ValueButton name={name} text={text} muted={!value}>
            <Icon as={IconCalendar} className="shrink-0 text-text-secondary" />
            {value && <PhonePrefix>{short}</PhonePrefix>}
            <span className="truncate">{text}</span>
          </ValueButton>
        }
      />
    </PropertyRow>
  );
}

export function AppearanceRow({
  icon,
  color,
  onChange,
  disabled,
}: {
  icon: string | null;
  color: LabelColor | null;
  onChange: (change: { icon?: ProjectIcon | null; color?: LabelColor | null }) => void;
  disabled?: boolean;
}) {
  const named = icon ? projectIcons[icon as ProjectIcon]?.name : undefined;
  const text = [named ?? 'Default', color ? colorName(color) : null].filter(Boolean).join(', ');
  return (
    <PropertyRow name="Icon">
      <AppearancePicker
        icon={icon}
        color={color}
        onChange={onChange}
        disabled={disabled}
        trigger={
          <ValueButton name="Icon" text={text} muted={!named && !color}>
            <ProjectGlyph project={{ icon, color }} />
            <span className="truncate">{text}</span>
          </ValueButton>
        }
      />
    </PropertyRow>
  );
}

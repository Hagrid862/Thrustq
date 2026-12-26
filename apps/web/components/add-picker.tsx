'use client';

/** "Add …" above or under a list: the button that opens a picker of what can be added. */
import { IconPlus } from '@tabler/icons-react';
import { Button } from './button';
import { Picker, type PickerItem } from './picker';

type Props = {
  /** The picker's name: "Add a project". */
  label: string;
  /** The button's words: "Add project". */
  text: string;
  items: readonly PickerItem[];
  onAdd: (value: string) => void;
  /** Why nothing can be added now; `undefined` while it can. */
  unavailable: string | undefined;
};

export function AddPicker({ label, text, items, onAdd, unavailable }: Props) {
  return (
    <Picker
      label={label}
      items={items}
      value={null}
      onValueChange={(value) => value !== null && onAdd(value)}
      disabled={Boolean(unavailable)}
      trigger={
        <Button size="small" icon={IconPlus} title={unavailable}>
          {text}
        </Button>
      }
    />
  );
}

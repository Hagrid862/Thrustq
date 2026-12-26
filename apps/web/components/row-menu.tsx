'use client';

/**
 * The "…" button of a row or a card, holding what else can be done with it (components.md, `row-menu`). The destructive
 * item comes last, in `danger/text`, and asks before it acts.
 */
import { IconDots } from '@tabler/icons-react';
import { type Ref, useRef } from 'react';
import { IconButton } from './icon-button';
import { DropdownMenu, type MenuItem } from './menu';

type Props = {
  /** The button's and the menu's name, with what they are for: "Actions for Beta". */
  label: string;
  items: readonly MenuItem[];
  /** The button, for a dialog to give the focus back to. */
  ref?: Ref<HTMLButtonElement>;
  /** `default` in a page's header. */
  size?: 'default' | 'small';
};

export function RowMenu({ label, items, ref, size = 'small' }: Props) {
  /** An item that opened something took the focus with it: the menu closing must not pull it back to the button. */
  const picked = useRef(false);
  return (
    <DropdownMenu
      label={label}
      align="end"
      items={items.map((item) => ({
        ...item,
        onSelect: () => {
          // A removal asks in a dialog, which takes the focus and gives it back itself.
          picked.current = item.tone !== 'danger';
          item.onSelect?.();
        },
      }))}
      finalFocus={() => {
        const keep = picked.current;
        picked.current = false;
        return !keep;
      }}
      trigger={<IconButton ref={ref} icon={IconDots} label={label} size={size} />}
    />
  );
}

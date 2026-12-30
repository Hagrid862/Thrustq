import { IconDots } from '@tabler/icons-react';
import type { Ref } from 'react';
import { IconButton } from './icon-button';
import { DropdownMenu, type MenuItems } from './menu';

type Props = {
  /** What the menu is about: "Actions for Alpha". The name of the button and of the menu. */
  label: string;
  items: MenuItems;
  /** For what opens from an item, such as a `ConfirmDialog`: focus comes back here. */
  ref?: Ref<HTMLButtonElement>;
  /** What gets focus when the menu closes, when it isn't the button (`DropdownMenu`). */
  finalFocus?: () => HTMLElement | boolean;
};

/** "⋯" at the end of a row: what is done to it now and then, so the row itself stays about its contents. */
export function RowMenu({ label, items, ref, finalFocus }: Props) {
  return (
    <DropdownMenu
      label={label}
      align="end"
      items={items}
      finalFocus={finalFocus}
      trigger={
        <IconButton
          ref={ref}
          icon={IconDots}
          label={label}
          tooltip="More"
          size="small"
          className="shrink-0 text-text-tertiary data-popup-open:bg-surface-pressed max-md:size-11"
        />
      }
    />
  );
}

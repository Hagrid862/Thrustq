'use client';

import { Select as LurtSelect, type SelectOption } from '@lurtia/lurt';
import { useFieldControl } from './field';

/** Base UI takes `null` as "nothing picked", so an option that stands for none needs a value of its own. */
export const NONE = 'none';

type Props = {
  /** `null` while nothing is picked, which shows the placeholder. */
  value: string | null;
  onValueChange: (value: string) => void;
  options: readonly SelectOption[];
  disabled?: boolean;
  /** Shown while nothing is picked. */
  placeholder?: string;
  'aria-label'?: string;
};

/**
 * A value picked from a short list: Lurt's `Select`, whose menu comes and goes with motion and is a sheet on a phone.
 * Label it with `Field`, or with `aria-label`. The app's `Select` (the browser's own) is what the other forms still use.
 */
export function DropdownSelect({ value, onValueChange, ...props }: Props) {
  return (
    <LurtSelect
      size="md"
      sheetOnPhones
      // As wide as the field, and no narrower than a name with its check mark.
      popupClassName="min-w-60"
      value={value}
      onValueChange={(next: string | null) => {
        if (next !== null && next !== value) onValueChange(next);
      }}
      {...useFieldControl(props)}
    />
  );
}

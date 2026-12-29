'use client';

import { type FieldSize, Select as LurtSelect, type SelectOptions } from '@lurtia/lurt';
import { useFieldControl } from './field';
import { isInvalid } from './text-input';

/** Base UI takes `null` as "nothing picked", so an option that stands for none needs a value of its own. */
export const NONE = 'none';

type Props = {
  /** `null` while nothing is picked, which shows the placeholder. */
  value: string | null;
  onValueChange: (value: string) => void;
  options: SelectOptions;
  disabled?: boolean;
  /** Shown while nothing is picked. */
  placeholder?: string;
  /** 40 px; `sm` (32 px) in a panel of options. */
  size?: FieldSize;
  /** Puts a search field above the options, for a list that may be long. */
  searchable?: boolean;
  searchPlaceholder?: string;
  /** Layout only, on the box around the control. */
  className?: string;
  'aria-label'?: string;
  'aria-labelledby'?: string;
  'aria-describedby'?: string;
};

/**
 * A value picked from a list: Lurt's `Select`, whose menu comes and goes with motion and is a sheet on a phone. Label it
 * with `Field`, or with `aria-label`.
 */
export function DropdownSelect({ value, onValueChange, size = 'md', ...props }: Props) {
  const { 'aria-invalid': invalid, ...control } = useFieldControl<typeof props & { 'aria-invalid'?: boolean }>(props);
  return (
    <LurtSelect
      size={size}
      sheetOnPhones
      // As wide as the field, and no narrower than a name with its check mark.
      popupClassName="min-w-60"
      value={value}
      onValueChange={(next: string | null) => {
        if (next !== null && next !== value) onValueChange(next);
      }}
      error={isInvalid(invalid) ? true : undefined}
      {...control}
    />
  );
}

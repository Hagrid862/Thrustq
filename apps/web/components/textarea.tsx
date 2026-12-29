'use client';

import type { ComponentPropsWithRef } from 'react';
import { cx } from '../lib/cx';
import { useFieldControl } from './field';
import { isInvalid, textControlEdge } from './text-input';

type Props = ComponentPropsWithRef<'textarea'>;

/**
 * The multi-line `input`: the same edge, states and focus ring as `TextInput`. Grows with its text
 * from a 64 px minimum; `className` (layout) can change that. Label it with `Field`.
 */
export function Textarea({ className, ...rest }: Props) {
  const textarea = useFieldControl(rest);

  return (
    <textarea
      data-invalid={isInvalid(textarea['aria-invalid']) ? '' : undefined}
      className={cx(
        // A browser that can't grow it with its text gets the handle.
        // Lurt's edge gives a textarea a 9 px border below, which counts as its bottom padding.
        'block min-h-20 w-full resize-none not-supports-[field-sizing:content]:resize-y rounded-control-lg px-4 pt-3 pb-1 field-sizing-content placeholder:text-text-tertiary disabled:placeholder:text-text-disabled',
        textControlEdge,
        className,
      )}
      {...textarea}
    />
  );
}

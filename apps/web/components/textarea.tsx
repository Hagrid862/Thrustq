'use client';

import type { ComponentPropsWithRef } from 'react';
import { cx } from '../lib/cx';
import { useFieldControl } from './field';
import { textControlEdge } from './text-input';

type Props = ComponentPropsWithRef<'textarea'>;

/**
 * The multi-line `input`: the same edge, states and focus ring as `TextInput`. Grows with its text
 * from a 64 px minimum; `className` (layout) can change that. Label it with `Field`.
 */
export function Textarea({ className, ...rest }: Props) {
  const textarea = useFieldControl(rest);

  return (
    <textarea
      className={cx(
        // The field grows with its text; the browser's resize handle is only for one that can't.
        'block min-h-64 w-full resize-y px-8 py-6 field-sizing-content placeholder:text-text-tertiary supports-[field-sizing:content]:resize-none',
        textControlEdge,
        'enabled:not-aria-invalid:hover:border-b-text-tertiary',
        'aria-invalid:border-danger-text',
        'disabled:border-b-border-default disabled:text-text-disabled disabled:placeholder:text-text-disabled',
        className,
      )}
      {...textarea}
    />
  );
}

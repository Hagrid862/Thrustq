'use client';

import { Textarea as LurtTextarea, type TextareaProps } from '@lurtia/lurt';
import { cx } from '../lib/cx';
import { useFieldControl } from './field';
import { isInvalid } from './text-input';

type Props = Omit<TextareaProps, 'label' | 'helper' | 'error' | 'loading' | 'loadingLabel'>;

/**
 * Several lines of text: Lurt's `Textarea`, grown with what is typed (a browser that can't do that gets the handle).
 * Native attributes and `ref` go to the `<textarea>`, `className` to the box around it: a rule for the text itself is
 * written as `[&_textarea]:…`. Label it with `Field`.
 */
export function Textarea({ className, ...rest }: Props) {
  const textarea = useFieldControl(rest);
  return (
    <LurtTextarea
      data-invalid={isInvalid(textarea['aria-invalid']) ? '' : undefined}
      className={cx(
        '[&_textarea]:field-sizing-content [&_textarea]:not-supports-[field-sizing:content]:resize-y',
        className,
      )}
      {...textarea}
    />
  );
}

'use client';

import { type CheckboxProps, Checkbox as LurtCheckbox } from '@lurtia/lurt';
import { useFieldControl } from './field';

/**
 * Lurt's `Checkbox` with its label and description; `Space` toggles it, and the whole row is the click target. It is
 * not a native input: take what changed from `onCheckedChange`, and set `indeterminate` as a prop.
 */
export function Checkbox(props: CheckboxProps) {
  return <LurtCheckbox {...useFieldControl(props)} />;
}

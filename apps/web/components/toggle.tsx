'use client';

import { Switch, type SwitchProps } from '@lurtia/lurt';
import { useFieldControl } from './field';

/**
 * An on/off setting that applies at once: Lurt's `Switch`, which a screen reader hears as "on" or "off" and `Space`
 * flips. Name the setting, not the state. Use `Checkbox` for a choice that is submitted with a form.
 */
export function Toggle(props: SwitchProps) {
  return <Switch {...useFieldControl(props)} />;
}

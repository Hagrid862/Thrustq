import { type ComponentPropsWithRef, type ReactNode, useId } from 'react';
import { cx } from '../lib/cx';
import { ChoiceFrame } from './checkbox';

type Props = Omit<ComponentPropsWithRef<'input'>, 'type' | 'role' | 'children'> & {
  /** The visible label after the switch; it is also the accessible name. Name the setting, not the state. */
  label: ReactNode;
  /** A second line under the label, `text/tertiary`; linked with `aria-describedby`. */
  description?: ReactNode;
};

/**
 * An on/off setting that applies at once: a native checkbox with `role="switch"`, so screen readers
 * say "on" and "off" and `Space` toggles it. The track is Lurt's, 28 × 16: `line-input` (3:1) with a white
 * knob when off; on, the accent with the knob moved to the end, so position shows the state, not only color. Use `Checkbox` for a choice that
 * is submitted with a form.
 *
 * Native attributes and `ref` go to the `<input>`, `className` (layout only) to the outer box.
 */
export function Toggle({ label, description, className, id, 'aria-describedby': describedBy, ...rest }: Props) {
  const generatedId = useId();
  const controlId = id ?? generatedId;
  const descriptionId = `${controlId}-description`;

  return (
    <ChoiceFrame
      label={label}
      description={description}
      descriptionId={descriptionId}
      controlId={controlId}
      className={className}
      // A switch stands alone or a row apart, so on a phone its 20 px line takes a 44 px hit area.
      labelClassName="touch-target"
      // The track (28) and the gap (8).
      descriptionClassName="pl-9"
      control={
        <>
          <input
            id={controlId}
            type="checkbox"
            // biome-ignore lint/a11y/useAriaPropsForRole: a native checkbox gives the switch role its checked state; aria-checked would duplicate it.
            role="switch"
            aria-describedby={cx(description ? descriptionId : undefined, describedBy) || undefined}
            className="peer sr-only"
            {...rest}
          />
          <span
            aria-hidden
            className={cx(
              'flex h-4 w-7 cursor-pointer items-center rounded-full bg-line-input p-0.5 motion-state',
              'peer-enabled:peer-not-checked:group-hover/choice:bg-text-muted',
              'peer-checked:bg-accent peer-enabled:peer-checked:group-hover/choice:bg-accent-hover',
              'peer-disabled:cursor-not-allowed peer-disabled:bg-disabled-bg',
              'peer-focus-visible:shadow-focus-accent',
              // The knob: a 12 px circle that slides 12 px; the slide becomes instant under reduced motion.
              'after:size-3 after:rounded-full after:bg-knob after:transition-[translate,background-color] after:duration-(--lurt-duration-base) after:ease-(--lurt-ease-standard)',
              'peer-checked:after:translate-x-3 peer-disabled:after:bg-disabled-text',
            )}
          />
        </>
      }
    />
  );
}

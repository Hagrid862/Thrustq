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
 * say "on" and "off" and `Space` toggles it. The 32 × 16 track has a 1 px `border/input` edge (3:1)
 * and a `text/tertiary` knob when off; on, it is `accent/button` with the knob in `accent/on-button`
 * moved to the end, so position shows the state, not only color. Use `Checkbox` for a choice that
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
      descriptionClassName="pl-40"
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
              'flex h-16 w-32 items-center rounded-full bg-surface-raised p-2 inset-ring inset-ring-border-input transition-colors duration-(--motion-hover-out) ease-(--motion-hover-easing) hover:duration-(--motion-hover-in)',
              'peer-enabled:peer-not-checked:hover:inset-ring-text-tertiary',
              'peer-checked:bg-accent-button peer-checked:inset-ring-accent-button peer-enabled:peer-checked:hover:bg-accent-button-hover peer-enabled:peer-checked:hover:inset-ring-accent-button-hover',
              'peer-disabled:bg-surface-hover peer-disabled:inset-ring-border-default',
              'peer-focus-visible:outline-2 peer-focus-visible:outline-accent-focus peer-focus-visible:outline-offset-2 peer-focus-visible:outline-solid',
              // The knob: a 12 px circle that slides 16 px; the slide becomes instant under reduced motion.
              'after:size-12 after:rounded-full after:bg-text-tertiary after:transition-[translate] after:duration-(--motion-optimistic) after:ease-(--motion-optimistic-easing)',
              'peer-checked:after:translate-x-16 peer-checked:after:bg-accent-on-button peer-disabled:after:bg-text-disabled',
              // Forced colors drops the ring and the fills: a border and a system-colored knob. 1 px less padding, so the
              // knob travels as before.
              'forced-colors:border forced-colors:border-[CanvasText] forced-colors:p-px forced-colors:after:bg-[CanvasText]',
              'forced-colors:peer-checked:border-[Highlight] forced-colors:peer-checked:bg-[Highlight] forced-colors:peer-checked:after:bg-[HighlightText]',
              'forced-colors:peer-disabled:border-[GrayText] forced-colors:peer-disabled:after:bg-[GrayText]',
            )}
          />
        </>
      }
    />
  );
}

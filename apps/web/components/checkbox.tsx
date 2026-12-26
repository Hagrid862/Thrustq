import { IconCheck } from '@tabler/icons-react';
import { type ComponentPropsWithRef, type ReactNode, useId } from 'react';
import { cx } from '../lib/cx';
import { Icon } from './icon';

type Props = Omit<ComponentPropsWithRef<'input'>, 'type' | 'children'> & {
  /** The visible label after the box; it is also the accessible name. */
  label: ReactNode;
  /** A second line under the label, `text/tertiary`; linked with `aria-describedby`. */
  description?: ReactNode;
};

/**
 * The shared frame of `Checkbox` and `Toggle`: the control and its label text (`type/body`,
 * `text/primary`) inside one `<label>`, so the whole row is the click target, and the description
 * (`type/small`, `text/tertiary`) under it, outside the label so it isn't part of the name.
 */
export function ChoiceFrame({
  control,
  controlId,
  label,
  description,
  descriptionId,
  className,
  labelClassName,
  descriptionClassName = 'pl-24',
}: {
  control: ReactNode;
  controlId: string;
  label: ReactNode;
  description?: ReactNode;
  descriptionId: string;
  className?: string;
  /** For the clickable row itself: a hit area. */
  labelClassName?: string;
  /** The description's indent: the control's width and the gap. */
  descriptionClassName?: string;
}) {
  return (
    <div className={cx('group inline-flex flex-col text-body', className)}>
      <label htmlFor={controlId} className={cx('relative flex items-start gap-8', labelClassName)}>
        <span className="grid h-20 shrink-0 place-items-center">{control}</span>
        <span className="text-text-primary group-has-disabled:text-text-disabled">{label}</span>
      </label>
      {description && (
        // Indented by the control and the gap (8), under the label text.
        <span
          id={descriptionId}
          className={cx('text-small text-text-tertiary group-has-disabled:text-text-disabled', descriptionClassName)}
        >
          {description}
        </span>
      )}
    </div>
  );
}

/**
 * A native checkbox with its label (accessibility.md: the filter options, settings). `Space`
 * toggles it, the whole label is the click target. The box is 16 px, `radius/4`, a `border/input`
 * edge (3:1) on `surface/raised`; checked is `accent/button` with the `icon/check` in
 * `accent/on-button`, so the state never depends on color alone. `aria-invalid` turns the edge
 * `danger/text`; show the message next to it.
 *
 * Native attributes and `ref` go to the `<input>`, `className` (layout only) to the outer box.
 */
export function Checkbox({ label, description, className, id, 'aria-describedby': describedBy, ...rest }: Props) {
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
      // On a phone the 20 px line takes a 44 px hit area. A stack of boxes keeps its lines 44 px apart (`max-md:gap-24`),
      // so the areas don't overlap.
      labelClassName="touch-target"
      control={
        <>
          <input
            id={controlId}
            type="checkbox"
            aria-describedby={cx(description ? descriptionId : undefined, describedBy) || undefined}
            className={cx(
              'peer col-start-1 row-start-1 size-16 appearance-none rounded-4 border border-border-input bg-surface-raised transition-colors duration-(--motion-hover-out) ease-(--motion-hover-easing) hover:duration-(--motion-hover-in)',
              'enabled:not-checked:not-aria-invalid:hover:border-text-tertiary',
              'checked:border-accent-button checked:bg-accent-button enabled:checked:hover:border-accent-button-hover enabled:checked:hover:bg-accent-button-hover',
              'aria-invalid:border-danger-text',
              'disabled:border-border-default disabled:bg-surface-hover',
            )}
            {...rest}
          />
          <Icon
            as={IconCheck}
            size={14}
            className="pointer-events-none invisible col-start-1 row-start-1 text-accent-on-button peer-checked:visible peer-disabled:text-text-disabled"
          />
        </>
      }
    />
  );
}

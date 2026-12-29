import { type ComponentPropsWithRef, type ReactNode, useId } from 'react';
import { cx } from '../lib/cx';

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
  descriptionClassName = 'pl-6',
}: {
  control: ReactNode;
  controlId: string;
  label: ReactNode;
  description?: ReactNode;
  descriptionId: string;
  className?: string;
  /** For the clickable row itself: a hit area. */
  labelClassName?: string;
  /** The indent that puts the description under the label text: the control and the gap (8). A 16 px box by default. */
  descriptionClassName?: string;
}) {
  return (
    <div className={cx('group group/choice inline-flex flex-col text-body', className)}>
      <label htmlFor={controlId} className={cx('flex items-start gap-2', labelClassName)}>
        <span className="grid h-5 shrink-0 place-items-center">{control}</span>
        <span className="text-text-primary group-has-disabled:text-text-disabled">{label}</span>
      </label>
      {description && (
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

/** The look of a checkbox, also for a box with no label of its own (a task of a Markdown list). */
export const checkboxClass = cx(
  'peer col-start-1 row-start-1 size-4 cursor-pointer appearance-none rounded-[0.3125rem] border-[1.5px] border-line-input bg-surface outline-hidden motion-state focus-visible:shadow-focus-accent',
  'enabled:not-checked:group-hover/choice:bg-surface-hover',
  'checked:border-accent checked:bg-accent enabled:checked:group-hover/choice:border-accent-hover enabled:checked:group-hover/choice:bg-accent-hover',
  'indeterminate:border-accent indeterminate:bg-accent',
  'aria-invalid:border-danger',
  'disabled:cursor-not-allowed disabled:border-line disabled:bg-disabled-bg',
);

/**
 * A native checkbox with its label (accessibility.md: the filter options, settings). `Space`
 * toggles it, the whole label is the click target. The box is Lurt's, 16 px with a 1.5 px edge (3:1);
 * checked is the accent with a mark that draws itself, so the state never depends on color alone. `aria-invalid` turns the edge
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
      control={
        <>
          <input
            id={controlId}
            type="checkbox"
            aria-describedby={cx(description ? descriptionId : undefined, describedBy) || undefined}
            className={checkboxClass}
            {...rest}
          />
          {/* The mark draws itself as the box is checked, as Lurt's does, and is taken back when it is cleared. */}
          <svg
            aria-hidden="true"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth={3.5}
            strokeLinecap="round"
            strokeLinejoin="round"
            className="pointer-events-none col-start-1 row-start-1 size-2.5 text-on-accent opacity-0 transition-[stroke-dashoffset,opacity] duration-(--lurt-duration-quick) [stroke-dasharray:1_2] [stroke-dashoffset:1.01] peer-checked:opacity-100 peer-checked:[stroke-dashoffset:0] peer-disabled:text-disabled-text"
          >
            <path d="M4 12l5 5L20 6" pathLength={1} />
          </svg>
          {/* Some of them, for a "Select all" whose `ref` sets `indeterminate`. */}
          <span
            aria-hidden="true"
            className="pointer-events-none col-start-1 row-start-1 h-0.5 w-2 scale-x-0 rounded-full bg-on-accent motion-state peer-indeterminate:scale-x-100"
          />
        </>
      }
    />
  );
}

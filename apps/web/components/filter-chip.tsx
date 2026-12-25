import { IconPlus, IconX } from '@tabler/icons-react';
import type { ComponentPropsWithRef, MouseEvent, ReactNode } from 'react';
import { cx } from '../lib/cx';
import { Icon } from './icon';

/** Figma `filter/chip` `Kind`. */
export type FilterChipKind = 'filter' | 'add' | 'overflow';

// 24 px (the filter bar's chips; `chip/label` is the 20 px one), `surface/raised`; hover fills with `surface/chip-hover`. Each kind adds its edge:
// `shadow/control`, or a dashed line on "+ Filter".
const chip =
  'inline-flex h-24 shrink-0 select-none items-center whitespace-nowrap rounded-6 border bg-surface-raised text-small-medium transition-colors duration-(--motion-hover-out) ease-(--motion-hover-easing) hover:bg-surface-chip-hover hover:duration-(--motion-hover-in)';

const raised = 'border-transparent shadow-control';

type ButtonProps = Omit<ComponentPropsWithRef<'button'>, 'children' | 'value'>;

type FilterProps = ButtonProps & {
  kind?: 'filter';
  /** "Status". */
  field: string;
  /** ":" in "Status: Todo", or words: "is not" in "Label is not Bug". */
  operator?: string;
  /** "Todo", or several: "Todo, In Progress". */
  value: string;
  onRemove: (event: MouseEvent<HTMLButtonElement>) => void;
};

type AddProps = ButtonProps & { kind: 'add'; children?: ReactNode };

type OverflowProps = ButtonProps & {
  kind: 'overflow';
  /** How many filter chips are not shown. */
  count: number;
};

type Props = FilterProps | AddProps | OverflowProps;

/**
 * `filter/chip` (components.md, #33).
 * - `filter`: "Status: Todo" and a × with a 24 px hit area. Two buttons side by side: the text opens
 *   the filters (`onClick`), the × removes the filter. `Tab` reaches both.
 * - `add`: the dashed "+ Filter" chip.
 * - `overflow`: the "+n" chip.
 *
 * Native attributes and `ref` go to the main button; `className` (layout only) to the chip.
 * Moving focus after a removal is up to the filter bar.
 */
export function FilterChip(props: Props) {
  if (props.kind === 'add') {
    const { kind, children = 'Filter', className, type = 'button', ...rest } = props;
    return (
      <button
        type={type}
        className={cx(
          chip,
          'touch-target gap-4 border-dashed border-border-strong pr-8 pl-6 text-text-secondary active:bg-surface-selected',
          className,
        )}
        {...rest}
      >
        <Icon as={IconPlus} size={14} />
        {children}
      </button>
    );
  }

  if (props.kind === 'overflow') {
    const { kind, count, className, type = 'button', ...rest } = props;
    return (
      <button
        type={type}
        // The name starts with the visible text, "+2" (WCAG 2.5.3).
        aria-label={`+${count} more ${count === 1 ? 'filter' : 'filters'}`}
        className={cx(chip, raised, 'touch-target px-8 text-text-secondary active:bg-surface-selected', className)}
        {...rest}
      >
        +{count}
      </button>
    );
  }

  const { kind, field, operator = ':', value, onRemove, className, type = 'button', ...rest } = props;
  return (
    // The chip draws the main button's pressed fill and focus ring, so they cover the whole chip.
    <span
      className={cx(
        chip,
        raised,
        'max-w-full',
        'has-[>[data-chip-body]:active]:bg-surface-selected',
        'has-[>[data-chip-body]:focus-visible]:outline-2 has-[>[data-chip-body]:focus-visible]:outline-accent-focus has-[>[data-chip-body]:focus-visible]:outline-offset-2 has-[>[data-chip-body]:focus-visible]:outline-solid',
        className,
      )}
    >
      <button
        type={type}
        data-chip-body
        className="touch-target h-full min-w-0 pr-4 pl-8 focus-visible:outline-none max-md:pr-12"
        {...rest}
      >
        {/* The ellipsis is on a box of its own: `overflow` on the button would clip its 44 px hit area. */}
        <span className="block truncate">
          <span className="font-normal text-text-secondary">{field}</span>
          {/* ":" hugs the field; a word needs the spaces, or the name reads "Labelis notBug". */}
          {operator !== ':' && ' '}
          <span className="font-normal text-text-tertiary">{operator}</span>{' '}
          <span className="text-text-primary">{value}</span>
        </span>
      </button>
      {/* A 24 × 24 segment after a 1 px divider (the chip's `remove`; the negative margin spans the chip's border, so the button itself is 24 px, which axe sees and a `::before` it does not), 44 × 44 to hit on phones. */}
      <button
        type="button"
        aria-label={`Remove ${field} filter`}
        onClick={onRemove}
        className="relative -my-px inline-flex h-24 w-24 shrink-0 items-center justify-center rounded-r-6 border-border-default border-l text-text-tertiary before:absolute before:-inset-y-px before:-right-1 before:left-0 hover:text-text-primary max-md:before:-inset-14"
      >
        <Icon as={IconX} size={14} />
      </button>
    </span>
  );
}

import { IconPlus, IconX } from '@tabler/icons-react';
import type { ComponentPropsWithRef, MouseEvent, ReactNode } from 'react';
import { cx } from '../lib/cx';
import { Icon } from './icon';

/** Figma `filter/chip` `Kind`. */
export type FilterChipKind = 'filter' | 'add' | 'overflow';

// 28 px (the filter bar's chips; `chip/label` is the 24 px one): a pill with Lurt's row fill, darker on hover.
const chip =
  'inline-flex h-7 shrink-0 cursor-pointer select-none items-center whitespace-nowrap rounded-control border border-transparent bg-row text-small-medium outline-hidden motion-state hover:bg-row-hover focus-visible:shadow-focus-accent';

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
          'touch-target gap-1 border-border-strong border-dashed bg-transparent pr-3 pl-2 text-text-secondary active:bg-surface-pressed',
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
        className={cx(chip, 'touch-target px-3 text-text-secondary active:bg-surface-pressed', className)}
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
        'max-w-full',
        'has-[>[data-chip-body]:active]:bg-surface-pressed',
        'has-[>[data-chip-body]:focus-visible]:shadow-focus-accent',
        className,
      )}
    >
      <button
        type={type}
        data-chip-body
        className="touch-target h-full min-w-0 cursor-pointer pr-1 pl-3 outline-hidden max-md:pr-3"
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
      {/* The chip's `remove`, 28 × 28 (the negative margin spans the chip's border), 44 × 44 to hit on phones. */}
      <button
        type="button"
        aria-label={`Remove ${field} filter`}
        onClick={onRemove}
        className="relative -my-px inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-control text-text-tertiary outline-hidden motion-state before:absolute before:inset-0 hover:text-text-primary focus-visible:shadow-focus-accent max-md:before:-inset-3.5"
      >
        <Icon as={IconX} size={14} />
      </button>
    </span>
  );
}

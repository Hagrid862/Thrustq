import type { ComponentPropsWithRef, ReactNode } from 'react';
import { cx } from '../lib/cx';
import { overlayItemClass, overlaySurface } from './overlay';

export type Suggestion = {
  key: string;
  label: string;
  /** Said before the label and not shown: what `leading` shows, such as an issue's status. */
  said?: string;
  /** Said in a quieter voice after the label. */
  detail?: string;
  /** A small mark before the label; hidden from assistive technology, which has the label. */
  leading?: ReactNode;
};

/** The rest, with `ref`, goes to the list: `Appear` marks it while it comes and goes. */
type Props = Omit<ComponentPropsWithRef<'div'>, 'id' | 'style' | 'children'> & {
  /** The list's id, for the editor's `aria-controls`. */
  id: string;
  /** What it lists: its accessible name. */
  label: string;
  /** Option `index` has the id `optionId(id, index)`, for the editor's `aria-activedescendant`. */
  items: readonly Suggestion[];
  active: number;
  onActiveChange: (index: number) => void;
  onPick: (index: number) => void;
  /** Where it sits, in the box around the field. Either `top` (below the caret) or `bottom` (above it). */
  style: { top?: number; bottom?: number; left: number };
};

export const suggestionOptionId = (listId: string, index: number) => `${listId}-option-${index}`;

/**
 * The list of the editor's pickers, `@`, `#`, `:` and `/` (components.md, "Mention picker"): a `listbox` on
 * `surface/overlay` at the caret, one `picker/item` each. Focus never enters it: the field keeps it and points at the
 * active option with `aria-activedescendant`, so the keys and the text go on working. A press on an option does not take
 * focus either, or the field would blur (and a description would close).
 */
export function SuggestionList({ id, label, items, active, onActiveChange, onPick, style, className, ...rest }: Props) {
  return (
    <div
      {...rest}
      id={id}
      data-side={style.bottom === undefined ? 'bottom' : 'top'}
      role="listbox"
      aria-label={label}
      onMouseDown={(event) => event.preventDefault()}
      style={style}
      className={cx(
        overlaySurface,
        'absolute z-10 flex max-h-68 w-70 max-w-full flex-col overflow-y-auto p-2 motion-pop',
        className,
      )}
    >
      {items.map((item, index) => (
        // biome-ignore lint/a11y/useKeyWithClickEvents: the keys are the field's (arrows and Enter); a press is for the mouse.
        // biome-ignore lint/a11y/useFocusableInteractive: see the list.
        <div
          key={item.key}
          id={suggestionOptionId(id, index)}
          role="option"
          aria-selected={index === active}
          data-highlighted={index === active ? '' : undefined}
          // A long list scrolls with the arrows.
          ref={index === active ? (element) => element?.scrollIntoView?.({ block: 'nearest' }) : undefined}
          onMouseMove={() => index !== active && onActiveChange(index)}
          onClick={() => onPick(index)}
          className={cx(overlayItemClass, 'shrink-0')}
        >
          {item.leading && (
            <span aria-hidden className="grid size-4 shrink-0 place-items-center">
              {item.leading}
            </span>
          )}
          {item.said && <span className="sr-only">{item.said}, </span>}
          {/* Before a quieter part a name is whole: on a narrow screen it is the name that says who. */}
          <span className={cx('truncate', item.detail ? 'max-w-[70%] shrink-0' : 'min-w-0 grow')}>{item.label}</span>
          {item.detail && <span className="ml-auto min-w-0 truncate text-small text-text-tertiary">{item.detail}</span>}
        </div>
      ))}
    </div>
  );
}

'use client';

import { Presence } from '@lurtia/lurt';
import { type ReactNode, useEffect, useRef } from 'react';
import { useEverPresent } from '../lib/use-ever-present';
import { contentId } from './app-shell';
import { Appear } from './appear';
import { Button } from './button';
import { FilterChip } from './filter-chip';

export type ChipModel = { key: string; field: string; value: string; onRemove: () => void };

type Props = {
  /** Keep its identity while nothing changes (`useMemo`): that is what the motion reads. */
  chips: readonly ChipModel[];
  onClear: () => void;
  /** The clearing button's label. */
  clearLabel?: ReactNode;
};

const keyOf = (chip: ChipModel) => chip.key;

/**
 * The set filters of the Inbox and the projects page as chips over the list, drawn like the issue lists' filter bar:
 * it stays at the top of the card, each chip comes and goes on its own and the bar folds away with the last one. Focus
 * goes to the next chip's ×, or the one before, then to the page.
 */
export function FilterChipsBar({ chips, onClear, clearLabel = 'Clear' }: Props) {
  const drawn = chips.length > 0;
  const entries = useEverPresent(chips, keyOf, drawn);
  const list = useRef<HTMLUListElement>(null);
  /** The key of the chip to focus once the removed one is gone; `null` for the page. */
  const refocus = useRef<{ key: string | null } | null>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the chips change, which is when a removal lands
  useEffect(() => {
    const target = refocus.current;
    if (!target) return;
    refocus.current = null;
    // The bar may be drawn again (between the list and "no results"): look it up after that.
    requestAnimationFrame(() => {
      const chip =
        target.key === null
          ? null
          : document.querySelector<HTMLElement>(
              `[data-chip="${CSS.escape(target.key)}"]:not([data-ending-style]) button[aria-label^="Remove"]`,
            );
      (chip ?? document.getElementById(contentId))?.focus();
    });
  }, [chips]);

  const remove = (chip: ChipModel) => {
    const index = chips.findIndex((other) => other.key === chip.key);
    refocus.current = { key: (chips[index + 1] ?? chips[index - 1])?.key ?? null };
    chip.onRemove();
  };

  return (
    <Appear>
      {drawn && (
        // The rows scrolled past it are covered in the card's padding too, as under the issue lists' bar.
        <div className="sticky top-0 z-20 motion-reflow [--reflow-slide:0px] first:before:absolute first:before:inset-x-0 first:before:bottom-full first:before:h-2 first:before:bg-surface-panel">
          {/* A box of its own to fold: one with a least height would open and close in one step. */}
          <div>
            <div className="flex min-h-filter-bar flex-wrap items-center gap-1.5 bg-surface-panel py-1 max-md:min-h-11">
              <ul ref={list} aria-label="Filters" className="flex min-w-0 flex-wrap items-center gap-1.5">
                {entries.map(({ key, item: chip, present, added }) => (
                  <Presence key={key} present={present} appear={added}>
                    <li data-chip={key} className="max-w-full min-w-0 motion-item [--collapse-gap:--spacing(1.5)]">
                      <span className="flex">
                        {/* Its text opens nothing here: the header's Filter does. */}
                        <FilterChip disabled field={chip.field} value={chip.value} onRemove={() => remove(chip)} />
                      </span>
                    </li>
                  </Presence>
                ))}
              </ul>
              {/* At the end of the last line, also when the chips take more than one. */}
              <Button
                variant="text"
                size="small"
                className="ml-auto"
                onClick={() => {
                  refocus.current = { key: null };
                  onClear();
                }}
              >
                {clearLabel}
              </Button>
            </div>
          </div>
        </div>
      )}
    </Appear>
  );
}

import { contentId } from './app-shell';
import { Button } from './button';
import { FilterChip } from './filter-chip';

export type RowChip = {
  key: string;
  field: string;
  value: string;
  /** Takes this filter off. */
  onRemove: () => void;
};

/**
 * The set filters of a list whose "Filter" is a menu (the Inbox, Projects): a chip each with its ×, and "Clear filters"
 * at the right end, as on the issue lists' filter bar. Nothing while there is none.
 */
export function FilterChipRow({ chips, onClear }: { chips: readonly RowChip[]; onClear: () => void }) {
  if (chips.length === 0) return null;
  // Focus goes to the next chip's ×, or the one before, then to the page.
  const remove = (button: EventTarget, change: () => void) => {
    const all = () => [...document.querySelectorAll<HTMLElement>('[data-filter-chips] button[aria-label^="Remove"]')];
    const index = all().indexOf(button as HTMLElement);
    change();
    // The row is drawn again, and may move between the list and "no results": look it up after that.
    requestAnimationFrame(() => {
      const left = all();
      (left[Math.min(Math.max(index, 0), left.length - 1)] ?? document.getElementById(contentId))?.focus();
    });
  };
  return (
    <div data-filter-chips className="flex flex-wrap items-center gap-6 px-16 py-6">
      {chips.map((chip) => (
        <FilterChip
          key={chip.key}
          field={chip.field}
          value={chip.value}
          onRemove={(event) => remove(event.currentTarget, chip.onRemove)}
        />
      ))}
      <Button
        variant="text"
        size="small"
        className="ml-auto max-md:h-36 max-md:px-12"
        onClick={(event) => remove(event.currentTarget, onClear)}
      >
        Clear filters
      </Button>
    </div>
  );
}

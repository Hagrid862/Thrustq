'use client';

import { Toggle } from '@lurtia/lurt';
import { labelColorSchema, projectIconSchema, type SyncRow } from '@thrustq/shared';
import { cx } from '../lib/cx';
import { useIssueMutate } from '../lib/issue/use-issue-mutation';
import { Button } from './button';
import { DocumentGlyph } from './document-glyph';
import { Icon } from './icon';
import { Popover } from './popover';
import { projectIconColors, projectIcons } from './project-icon';

const choice =
  'touch-target flex size-button items-center justify-center rounded-control motion-state hover:bg-surface-overlay-hover focus-visible:outline-1 focus-visible:outline-accent-focus focus-visible:outline-solid';

/** The chosen color is tinted and ringed: Lurt's own fill is the accent, on which a green dot is lost. */
const colorChoice = cx(
  'data-pressed:bg-surface-selected data-pressed:inset-ring-1 data-pressed:inset-ring-accent-button',
  'not-data-disabled:data-pressed:hover:bg-surface-selected not-data-disabled:data-pressed:active:bg-surface-selected',
);

const colorName = (color: string) => `${color.charAt(0).toUpperCase()}${color.slice(1)}`;

/** The document's icon (#710) as the button that changes it and its color. Works offline. */
export function DocumentIconPicker({ document, canEdit }: { document: SyncRow<'document'>; canEdit: boolean }) {
  const mutate = useIssueMutate();
  const set = (change: { icon?: (typeof projectIconSchema.options)[number] | null; color?: typeof document.color }) =>
    void mutate('document.set_appearance', { document_id: document.id, ...change });

  if (!canEdit) {
    return (
      <span className="flex size-button items-center justify-center">
        <DocumentGlyph document={document} size={20} />
      </span>
    );
  }
  return (
    <Popover
      label="Icon and color"
      className="flex w-50 flex-col gap-2 p-2"
      trigger={
        <button type="button" aria-label="Change icon and color" title="Change icon and color" className={choice}>
          <DocumentGlyph document={document} size={20} />
        </button>
      }
    >
      <fieldset className="m-0 grid grid-cols-4 gap-1 border-0 p-0">
        <legend className="sr-only">Icon</legend>
        {projectIconSchema.options.map((value) => (
          <Toggle
            key={value}
            size="sm"
            aria-label={projectIcons[value].name}
            title={projectIcons[value].name}
            pressed={document.icon === value}
            onPressedChange={() => set({ icon: value })}
            icon={<Icon as={projectIcons[value].icon} />}
          />
        ))}
      </fieldset>
      <fieldset className="m-0 flex justify-between border-0 p-0">
        <legend className="sr-only">Color</legend>
        {labelColorSchema.options.map((value) => (
          <Toggle
            key={value}
            size="sm"
            aria-label={colorName(value)}
            title={colorName(value)}
            pressed={document.color === value}
            onPressedChange={() => set({ color: value })}
            className={colorChoice}
            // `block`: Lurt puts the icon in a span of its own, where an empty inline box has no size.
            icon={<span aria-hidden className={cx('block size-3 rounded-full bg-current', projectIconColors[value])} />}
          />
        ))}
      </fieldset>
      <Button
        variant="text"
        size="small"
        disabled={document.icon === null && document.color === null}
        onClick={() => set({ icon: null, color: null })}
      >
        Use the default
      </Button>
    </Popover>
  );
}

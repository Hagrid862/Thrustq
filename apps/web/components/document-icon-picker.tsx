'use client';

import { labelColorSchema, projectIconSchema, type SyncRow } from '@thrustq/shared';
import { cx } from '../lib/cx';
import { useIssueMutate } from '../lib/issue/use-issue-mutation';
import { Button } from './button';
import { DocumentGlyph } from './document-glyph';
import { Icon } from './icon';
import { Popover } from './popover';
import { projectIconColors, projectIcons } from './project-icon';

const choice =
  'touch-target flex size-button items-center justify-center rounded-6 hover:bg-surface-overlay-hover focus-visible:outline-1 focus-visible:outline-accent-focus focus-visible:outline-solid';

const colorName = (color: string) => `${color.charAt(0).toUpperCase()}${color.slice(1)}`;

/** The document's icon (#710) as the button that changes it and its color. Works offline. */
export function DocumentIconPicker({ document, canEdit }: { document: SyncRow<'document'>; canEdit: boolean }) {
  const mutate = useIssueMutate();
  const set = (change: { icon?: (typeof projectIconSchema.options)[number] | null; color?: typeof document.color }) =>
    void mutate('document.set_appearance', { document_id: document.id, ...change });

  if (!canEdit) return <DocumentGlyph document={document} />;
  return (
    <Popover
      label="Icon and color"
      className="flex w-200 flex-col gap-8 p-8"
      trigger={
        <button type="button" aria-label="Change icon and color" title="Change icon and color" className={choice}>
          <DocumentGlyph document={document} />
        </button>
      }
    >
      <fieldset className="m-0 grid grid-cols-[repeat(4,auto)] justify-between gap-y-4 border-0 p-0">
        <legend className="sr-only">Icon</legend>
        {projectIconSchema.options.map((value) => (
          <button
            key={value}
            type="button"
            aria-label={projectIcons[value].name}
            title={projectIcons[value].name}
            aria-pressed={document.icon === value}
            onClick={() => set({ icon: value })}
            className={cx(choice, document.icon === value && 'bg-surface-overlay-pressed shadow-control')}
          >
            <Icon as={projectIcons[value].icon} />
          </button>
        ))}
      </fieldset>
      <fieldset className="m-0 flex justify-between border-0 p-0">
        <legend className="sr-only">Color</legend>
        {labelColorSchema.options.map((value) => (
          <button
            key={value}
            type="button"
            aria-label={colorName(value)}
            title={colorName(value)}
            aria-pressed={document.color === value}
            onClick={() => set({ color: value })}
            className={cx(choice, document.color === value && 'bg-surface-overlay-pressed shadow-control')}
          >
            <span aria-hidden className={cx('size-12 rounded-full bg-current', projectIconColors[value])} />
          </button>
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

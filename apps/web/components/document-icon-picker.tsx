'use client';

import type { SyncRow } from '@thrustq/shared';
import { cx } from '../lib/cx';
import { useIssueMutate } from '../lib/issue/use-issue-mutation';
import { AppearancePicker } from './appearance-picker';
import { DocumentGlyph } from './document-glyph';

/** A tile, as an empty state's glyph has, so the icon is a part of the page's head and not a stray mark over it. */
const tile = 'grid size-40 place-items-center rounded-12 bg-surface-chip';

/** The document's icon (#710) as the button that changes it and its color. Works offline. */
export function DocumentIconPicker({ document, canEdit }: { document: SyncRow<'document'>; canEdit: boolean }) {
  const mutate = useIssueMutate();

  if (!canEdit)
    return (
      <span className={tile}>
        <DocumentGlyph document={document} size={20} />
      </span>
    );
  return (
    <AppearancePicker
      icon={document.icon}
      color={document.color}
      onChange={(change) => void mutate('document.set_appearance', { document_id: document.id, ...change })}
      trigger={
        <button
          type="button"
          aria-label="Change icon and color"
          title="Change icon and color"
          className={cx(
            tile,
            'touch-target cursor-pointer hover:bg-surface-chip-hover focus-visible:outline-2 focus-visible:outline-accent-focus focus-visible:outline-solid',
          )}
        >
          <DocumentGlyph document={document} size={20} />
        </button>
      }
    />
  );
}

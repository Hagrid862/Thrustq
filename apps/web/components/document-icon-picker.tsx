'use client';

import type { SyncRow } from '@thrustq/shared';
import { useIssueMutate } from '../lib/issue/use-issue-mutation';
import { AppearancePicker, appearanceChoiceClass } from './appearance-picker';
import { DocumentGlyph } from './document-glyph';

/** The document's icon (#710) as the button that changes it and its color. Works offline. */
export function DocumentIconPicker({ document, canEdit }: { document: SyncRow<'document'>; canEdit: boolean }) {
  const mutate = useIssueMutate();

  if (!canEdit) return <DocumentGlyph document={document} />;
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
          className={appearanceChoiceClass}
        >
          <DocumentGlyph document={document} />
        </button>
      }
    />
  );
}

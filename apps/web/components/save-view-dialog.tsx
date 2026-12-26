'use client';

import { Dialog } from '@base-ui/react/dialog';
import type { DisplayOptions, SavedViewLayout } from '@thrustq/shared';
import type { RefObject } from 'react';
import type { IssueFilters } from '../lib/filters/model';
import type { SavedViewTarget } from '../lib/saved-views/model';
import { useCreateView } from '../lib/saved-views/use-create-view';
import { useSavedViewActions } from '../lib/saved-views/use-saved-view-actions';
import { DialogPopup } from './dialog-popup';
import { scrimClass } from './overlay';
import { SaveViewForm } from './save-view-form';

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workspace: string;
  target: SavedViewTarget;
  filters: IssueFilters;
  layout: SavedViewLayout;
  /** The display options on screen (#694). */
  display?: DisplayOptions;
  /** Where focus goes on close: the view menu's button, which is not the element focused when the menu opened it. */
  returnFocus?: RefObject<HTMLElement | null>;
};

/**
 * "Save as new view" from the header menu of a saved view (F19 step 3): the name form of "Save view" in a dialog, since
 * the menu has no button to anchor a popover to. The new view keeps the filters and the layout on screen; the view it
 * was made from stays as it was.
 */
export function SaveViewDialog({
  open,
  onOpenChange,
  workspace,
  target,
  filters,
  layout,
  display,
  returnFocus,
}: Props) {
  const save = useCreateView(workspace);
  const { canEdit } = useSavedViewActions();
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange} disablePointerDismissal>
      <Dialog.Portal>
        <Dialog.Backdrop className={scrimClass} />
        <DialogPopup
          finalFocus={returnFocus}
          className="w-400 p-16 max-h-[calc(100dvh-var(--space-16))] overflow-y-auto"
        >
          <Dialog.Title className="text-section text-text-primary">Save as new view</Dialog.Title>
          <Dialog.Description className="mt-8 mb-16 text-reading text-text-secondary">
            Keeps the filters and layout you see now. The view you are on stays as it was.
          </Dialog.Description>
          <SaveViewForm
            submitLabel="Save view"
            disabled={!canEdit}
            onCancel={() => onOpenChange(false)}
            onSubmit={async (name) => {
              if (await save({ name, target, filters, layout, display })) onOpenChange(false);
            }}
          />
        </DialogPopup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

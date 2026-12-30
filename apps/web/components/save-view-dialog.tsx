'use client';

import { Dialog } from '@base-ui/react/dialog';
import type { RefObject } from 'react';
import type { ViewSeed } from '../lib/saved-views/dialogs';
import { useCreateView } from '../lib/saved-views/use-create-view';
import { useSavedViewActions } from '../lib/saved-views/use-saved-view-actions';
import { useShareTeamOfTarget } from '../lib/saved-views/use-view-sharing';
import { useSyncIdentity } from '../lib/sync/provider';
import { formDialog, scrimClass } from './overlay';
import { SaveViewForm } from './save-view-form';

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workspace: string;
  /** What is on screen: the new view's. */
  seed: ViewSeed;
  /** Where focus goes on close: the menu's button, which is not the element focused when the menu opened it. */
  returnFocus?: RefObject<HTMLElement | null>;
};

/**
 * The name form of "Save view" in a dialog, for where there is no button to anchor a popover to: a page's "⋯" menu, the
 * command menu, and "Save as new view" of a saved view (F19 step 3), which leaves that view as it was.
 */
export function SaveViewDialog({ open, onOpenChange, workspace, seed, returnFocus }: Props) {
  const save = useCreateView(workspace);
  const { canEdit } = useSavedViewActions();
  const identity = useSyncIdentity();
  const team = useShareTeamOfTarget(seed.target, identity?.userId ?? '');
  const { fromView, ...view } = seed;
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange} disablePointerDismissal>
      <Dialog.Portal>
        <Dialog.Backdrop className={scrimClass} />
        <Dialog.Popup aria-modal="true" finalFocus={returnFocus} className={formDialog}>
          <Dialog.Title className="text-section text-text-primary">
            {fromView ? 'Save as new view' : 'Save view'}
          </Dialog.Title>
          <Dialog.Description className="mt-2 mb-4 text-reading text-text-secondary">
            Keeps the filters, grouping, ordering and layout you see now.
            {fromView && ' The view you are on stays as it was.'}
          </Dialog.Description>
          <SaveViewForm
            submitLabel="Save view"
            disabled={!canEdit}
            shareWith={team}
            onCancel={() => onOpenChange(false)}
            onSubmit={async (name, share) => {
              if (await save({ ...view, name, shareWith: share ? team?.id : undefined })) onOpenChange(false);
            }}
          />
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

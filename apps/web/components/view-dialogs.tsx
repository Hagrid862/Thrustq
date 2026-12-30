'use client';

import { Dialog } from '@base-ui/react/dialog';
import type { SyncRow } from '@thrustq/shared';
import { usePathname, useRouter } from 'next/navigation';
import { type RefObject, useEffect, useMemo, useState } from 'react';
import { contentId } from '../lib/content-id';
import { restoreLostFocus } from '../lib/focus';
import { routes } from '../lib/routes';
import {
  closeViewDialog,
  markLeaving,
  resetViewDialogs,
  unmarkLeaving,
  useViewDialog,
  type ViewDialogState,
} from '../lib/saved-views/dialogs';
import { useSavedViewActions } from '../lib/saved-views/use-saved-view-actions';
import { sharedAudience, useShareTeam } from '../lib/saved-views/use-view-sharing';
import { useRow, useTeamOfPerson } from '../lib/store';
import { useSyncIdentity } from '../lib/sync/provider';
import { ConfirmDialog } from './confirm-dialog';
import { formDialog, scrimClass } from './overlay';
import { SaveViewDialog } from './save-view-dialog';
import { SaveViewForm } from './save-view-form';

/**
 * The dialogs of the saved views, once for the whole workspace: rename, delete, share, stop sharing and save. Whoever
 * opens one (`openViewDialog`) may be gone before it closes: a sidebar row that was deleted, a page that was left.
 */
export function ViewDialogs({ workspace }: { workspace: string }) {
  const state = useViewDialog();
  const identity = useSyncIdentity();
  useEffect(() => resetViewDialogs, []);
  if (!state || !identity) return null;
  // Keyed by the opening: every dialog starts anew, with an empty form.
  return <OpenedDialog key={state.opening} workspace={workspace} userId={identity.userId} state={state} />;
}

function OpenedDialog({
  workspace,
  userId,
  state,
}: {
  workspace: string;
  userId: string;
  state: NonNullable<ViewDialogState>;
}) {
  // Drawn closed first and opened a render later: a dialog that is mounted open would be there at once, without motion.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const open = mounted && state.open;
  const returnFocus = useMemo(
    () => (state.returnFocus ? { current: state.returnFocus } : undefined),
    [state.returnFocus],
  );
  const { request } = state;
  if (request.kind === 'create') {
    return (
      <SaveViewDialog
        open={open}
        onOpenChange={(next) => !next && closeViewDialog()}
        workspace={workspace}
        seed={request.seed}
        returnFocus={returnFocus}
      />
    );
  }
  return (
    <ExistingViewDialog
      workspace={workspace}
      userId={userId}
      open={open}
      kind={request.kind}
      view={request.view}
      returnFocus={returnFocus}
    />
  );
}

function ExistingViewDialog({
  workspace,
  userId,
  open,
  kind,
  view,
  returnFocus,
}: {
  workspace: string;
  userId: string;
  open: boolean;
  kind: 'rename' | 'delete' | 'share' | 'unshare';
  view: SyncRow<'saved_view'>;
  returnFocus: RefObject<HTMLElement | null> | undefined;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const actions = useSavedViewActions();
  const project = useRow('project', view.project_id);
  const team = useTeamOfPerson(view.team_id ?? '', userId);
  const shareable = useShareTeam(view, userId);
  const sharedWith = useRow('team', view.shared_with_team_id ?? '');
  const onOpenChange = (next: boolean) => {
    if (!next) closeViewDialog();
  };

  if (kind === 'rename') {
    return (
      <Dialog.Root open={open} onOpenChange={onOpenChange} disablePointerDismissal>
        <Dialog.Portal>
          <Dialog.Backdrop className={scrimClass} />
          <Dialog.Popup aria-modal="true" finalFocus={returnFocus} className={formDialog}>
            <Dialog.Title className="mb-4 text-section text-text-primary">Rename view</Dialog.Title>
            <SaveViewForm
              submitLabel="Rename view"
              initialName={view.name}
              disabled={!actions.canEdit}
              onCancel={closeViewDialog}
              onSubmit={async (name) => {
                if (await actions.rename(view.id, name)) closeViewDialog();
              }}
            />
          </Dialog.Popup>
        </Dialog.Portal>
      </Dialog.Root>
    );
  }

  if (kind === 'share') {
    if (!shareable) return null;
    return (
      <ConfirmDialog
        title={`Share “${view.name}” with ${shareable.name}?`}
        confirmLabel="Share with team"
        open={open}
        onOpenChange={onOpenChange}
        returnFocus={returnFocus}
        onConfirm={async () => {
          await actions.setSharing(view.id, shareable.id);
        }}
      >
        {sharedAudience(shareable)} will see it under Team views. They see only the issues they can see, and only you
        can change it, share it or delete it.
      </ConfirmDialog>
    );
  }

  const teamName = sharedWith?.name ?? 'the team';
  if (kind === 'unshare') {
    return (
      <ConfirmDialog
        title={`Stop sharing “${view.name}”?`}
        confirmLabel="Stop sharing"
        open={open}
        onOpenChange={onOpenChange}
        returnFocus={returnFocus}
        onConfirm={async () => {
          await actions.setSharing(view.id, null);
        }}
      >
        It leaves Team views for everyone in {teamName} and stays in your Saved views.
      </ConfirmDialog>
    );
  }

  /** Where the person goes when the view they are on is deleted: the page it was a view of, My issues when gone. */
  const parent =
    view.scope === 'project' && project
      ? routes.project(workspace, project.prefix)
      : view.scope === 'team' && team
        ? routes.team(workspace, team.id)
        : routes.myIssues(workspace);
  const remove = async () => {
    // Leave first: the row is gone from the copy as soon as the mutation is made, and its page would say Not found.
    if (pathname === routes.view(workspace, view.id)) {
      markLeaving(view.id);
      router.replace(parent);
    }
    if (!(await actions.remove(view.id))) {
      unmarkLeaving(view.id);
      return;
    }
    // The row or the menu that asked is gone: focus goes to the page, not to `body` (WCAG 2.4.3).
    restoreLostFocus(() => document.getElementById(contentId)?.focus());
  };
  return (
    <ConfirmDialog
      tone="danger"
      title={`Delete “${view.name}”?`}
      confirmLabel="Delete view"
      open={open}
      onOpenChange={onOpenChange}
      returnFocus={returnFocus}
      onConfirm={remove}
    >
      {view.shared_with_team_id
        ? `It leaves Team views for everyone in ${teamName}. The issues in it are not touched.`
        : 'It leaves Saved views. The issues in it are not touched.'}
    </ConfirmDialog>
  );
}

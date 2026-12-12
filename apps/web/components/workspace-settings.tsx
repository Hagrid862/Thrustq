'use client';

import { useStoreStatus, useWorkspace, useWorkspaceRole } from '../lib/store';
import { useSyncEngine, useSyncIdentity, useSyncStatus } from '../lib/sync/provider';
import { renameMessage, renameWorkspace } from '../lib/workspace/rename-workspace';
import { RenameForm } from './rename-form';
import { ShellContent } from './shell-content';
import { ShellHeader } from './shell-header';
import { ShellNotFound } from './shell-not-found';
import { ShellPlaceholder } from './shell-placeholder';

const TITLE = 'Settings';

type Props = {
  /** For tests. */
  rename?: typeof renameWorkspace;
};

/**
 * Workspace settings (#224): the name, owners only. Reached from the workspace menu, whose Settings item only owners
 * see; the page checks the role again, so a member who opens the address gets the same Not found as for a page that
 * doesn't exist (D3), after the local copy has answered who they are. Until then, the skeleton: a missing role is not
 * yet "not an owner".
 */
export function WorkspaceSettings({ rename = renameWorkspace }: Props) {
  const identity = useSyncIdentity();
  const status = useStoreStatus();
  const sync = useSyncStatus();
  const role = useWorkspaceRole(identity?.userId);
  const workspace = useWorkspace(identity?.workspaceId ?? '');

  if (!identity || status !== 'ready') return <ShellPlaceholder title={TITLE} />;
  if (role === 'owner') return <WorkspaceRenameForm name={workspace?.name ?? ''} rename={rename} />;
  // A member, or someone with no current membership in a copy that has had its first pull (a row missing from it is
  // then really missing). Before that pull the role may still be on its way.
  if (role !== null || sync.hasCopy) return <ShellNotFound />;
  return <ShellPlaceholder title={TITLE} />;
}

/**
 * The name field and Save, as `RenameForm` makes them. The new name shows in the sidebar with the pull that follows
 * the save, and on other clients with theirs. The address and the issue IDs never change (D15), so they are not
 * editable here.
 */
function WorkspaceRenameForm({ name, rename }: { name: string; rename: typeof renameWorkspace }) {
  const engine = useSyncEngine();
  return (
    <>
      <ShellHeader title={TITLE} />
      <ShellContent>
        <RenameForm
          label="Workspace name"
          hint="Shown in the sidebar and in invitations. The address and issue IDs stay the same."
          name={name}
          rename={(value) => (engine ? rename(engine, value) : Promise.resolve({ kind: 'failed' }))}
          message={renameMessage}
          renamedToast="Workspace renamed"
          autoComplete="organization"
        />
      </ShellContent>
    </>
  );
}

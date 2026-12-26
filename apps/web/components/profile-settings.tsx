'use client';

import type { WorkspaceRole as Role } from '@thrustq/shared';
import { useId } from 'react';
import { cx } from '../lib/cx';
import { setNameMessage, setOwnName } from '../lib/profile/set-name';
import { useStoreStatus, useUser, useWorkspaceRole } from '../lib/store';
import { useSyncEngine, useSyncIdentity, useSyncStatus } from '../lib/sync/provider';
import { DangerZone } from './danger-zone';
import { LeaveWorkspaceSection } from './leave-workspace-section';
import { PictureField } from './picture-field';
import { RenameForm } from './rename-form';
import { SettingsLayout, settingsSection } from './settings-layout';
import { ShellContent } from './shell-content';
import { ShellHeader } from './shell-header';
import { ShellNotFound } from './shell-not-found';
import { ShellPlaceholder } from './shell-placeholder';

const TITLE = 'Profile';

const ROLE_NAMES: Record<Role, string> = { owner: 'Owner', admin: 'Admin', member: 'Member', guest: 'Guest' };

type Props = {
  /** For tests. */
  save?: typeof setOwnName;
};

/**
 * The "Profile" page (#585, no Figma frame: built from `docs/design` with the settings pages): the person's picture
 * (#700) and display name, the field-and-Save pattern of the other renames. Every member has it, so it only waits for the local copy to
 * know who they are; someone with no current membership in a copy that has had its first pull gets Not found.
 */
export function ProfileSettings({ save = setOwnName }: Props) {
  const identity = useSyncIdentity();
  const status = useStoreStatus();
  const sync = useSyncStatus();
  const role = useWorkspaceRole(identity?.userId);
  const user = useUser(identity?.userId);
  const engine = useSyncEngine();

  if (!identity || status !== 'ready') return <ShellPlaceholder title={TITLE} />;
  if (role === null || !user) return sync.hasCopy ? <ShellNotFound /> : <ShellPlaceholder title={TITLE} />;
  return (
    <>
      <ShellHeader title={TITLE} />
      <ShellContent>
        <SettingsLayout>
          <div className={cx(settingsSection, 'gap-24')}>
            <PictureField
              label="Picture"
              hint="Shown beside your name. The middle square of the file is used."
              name={user.name ?? user.email}
              colorKey={user.id}
              target={{ kind: 'avatar' }}
              pictureId={user.avatar_id}
            />
            <RenameForm
              label="Display name"
              hint={`People see it instead of your email address, ${user.email}. It is the same in every workspace.`}
              name={user.name ?? ''}
              rename={(value) => (engine ? save(engine, value) : Promise.resolve({ kind: 'failed' }))}
              message={setNameMessage}
              renamedToast="Name saved"
              autoComplete="name"
            />
          </div>
          <Membership email={user.email} role={role} />
          <DangerZone>
            <LeaveWorkspaceSection />
          </DangerZone>
        </SettingsLayout>
      </ShellContent>
    </>
  );
}

/** What the workspace knows the person as: the address they sign in with and their role, which only others change. */
function Membership({ email, role }: { email: string; role: Role }) {
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} className={settingsSection}>
      <h2 id={headingId} className="m-0 text-section text-text-primary">
        Your membership
      </h2>
      <dl className="m-0 grid grid-cols-[auto_minmax(0,1fr)] gap-x-24 gap-y-8 text-body">
        <dt className="text-text-tertiary">Email</dt>
        <dd className="m-0 truncate text-text-primary">{email}</dd>
        <dt className="text-text-tertiary">Role</dt>
        <dd className="m-0 text-text-primary">{ROLE_NAMES[role]}</dd>
      </dl>
    </section>
  );
}

'use client';

import { setNameMessage, setOwnName } from '../lib/profile/set-name';
import { useStoreStatus, useUser, useWorkspaceRole } from '../lib/store';
import { useSyncEngine, useSyncIdentity, useSyncStatus } from '../lib/sync/provider';
import { GitBranchPreferences } from './git-branch-preferences';
import { GithubAccountSection } from './github-account-section';
import { PictureField } from './picture-field';
import { RenameForm } from './rename-form';
import { SettingsColumns, SettingsPageColumn, SettingsPlaceholder } from './settings-page';
import { SettingsSection } from './settings-section';
import { ShellContent } from './shell-content';
import { ShellHeader } from './shell-header';
import { ShellNotFound } from './shell-not-found';

const TITLE = 'Profile';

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

  if (!identity || status !== 'ready') return <SettingsPlaceholder title={TITLE} />;
  if (role === null || !user) return sync.hasCopy ? <ShellNotFound /> : <SettingsPlaceholder title={TITLE} />;
  return (
    <>
      <ShellHeader title={TITLE} />
      <ShellContent>
        <SettingsPageColumn>
          <SettingsColumns
            side={
              <>
                <GitBranchPreferences />
                <GithubAccountSection />
              </>
            }
          >
            <SettingsSection title="General" headingId="profile-general-heading">
              <PictureField
                label="Picture"
                hint="Shown beside your name. The middle square of the file is used."
                name={user.name ?? user.email}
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
            </SettingsSection>
          </SettingsColumns>
        </SettingsPageColumn>
      </ShellContent>
    </>
  );
}

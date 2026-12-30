'use client';

import { IconDownload } from '@tabler/icons-react';
import { isWorkspaceAdmin } from '@thrustq/shared';
import dynamic from 'next/dynamic';
import { useParams } from 'next/navigation';
import { useEffect, useId, useState } from 'react';
import { useStoreStatus, useWorkspace, useWorkspaceRole } from '../lib/store';
import { useConnectionGuard, useSyncEngine, useSyncIdentity, useSyncStatus } from '../lib/sync/provider';
import { toast } from '../lib/toast';
import { startExport } from '../lib/workspace/export-workspace';
import { renameMessage, renameWorkspace } from '../lib/workspace/rename-workspace';
import { Appear } from './appear';
import { Button } from './button';
import { LeaveWorkspace } from './leave-workspace';
import { PictureField } from './picture-field';
import { RenameForm } from './rename-form';
import { SettingsColumns, SettingsPageColumn, SettingsPlaceholder } from './settings-page';
import { arrival, SettingsSection } from './settings-section';
import { ShellContent } from './shell-content';
import { ShellHeader } from './shell-header';
import { ShellNotFound } from './shell-not-found';
import { Tooltip } from './tooltip';
import { DeleteWorkspace } from './workspace-deletion';

const TITLE = 'Settings';

/** Loaded when an owner asks for the list. */
const WorkspaceFiles = dynamic(() => import('./workspace-files').then((module) => module.WorkspaceFiles), {
  ssr: false,
});

/** How long Export data stays off after a click. */
export const EXPORT_COOLDOWN_MS = 5000;

type Props = {
  /** For tests. */
  rename?: typeof renameWorkspace;
  /** For tests: starts the download of the export. */
  exportData?: typeof startExport;
};

/**
 * Workspace settings (#224, #133), "General" in the list of settings: the logo and the name for owners and admins, the
 * export, the files and the deletion (#700) for owners, and leaving the workspace for everyone in it, which is all a member
 * or a guest sees. The page checks the role after the local copy has answered who the person is. Until then, the
 * skeleton: a missing role is not yet "not an owner".
 */
export function WorkspaceSettings({ rename = renameWorkspace, exportData = startExport }: Props) {
  const identity = useSyncIdentity();
  const status = useStoreStatus();
  const sync = useSyncStatus();
  const role = useWorkspaceRole(identity?.userId);
  const workspace = useWorkspace(identity?.workspaceId ?? '');

  if (!identity || status !== 'ready') return <SettingsPlaceholder title={TITLE} />;
  if (isWorkspaceAdmin(role)) {
    return (
      <WorkspaceSettingsPage
        owner={role === 'owner'}
        workspaceId={identity.workspaceId}
        name={workspace?.name ?? ''}
        logoId={workspace?.logo_id}
        deleteAfter={workspace?.delete_after}
        rename={rename}
        exportData={exportData}
      />
    );
  }
  // Leaving is the one thing here for someone who doesn't run the workspace.
  if (role !== null) {
    return (
      <>
        <ShellHeader title={TITLE} />
        <ShellContent>
          <SettingsPageColumn>
            <LeaveWorkspace />
          </SettingsPageColumn>
        </ShellContent>
      </>
    );
  }
  // No current membership in a copy that has had its first pull: a row missing from it is then really missing. Before
  // that pull the role may still be on its way.
  if (sync.hasCopy) return <ShellNotFound />;
  return <SettingsPlaceholder title={TITLE} />;
}

type PageProps = {
  /** The export and the deletion are the owners' alone. */
  owner: boolean;
  workspaceId: string;
  name: string;
  logoId: string | null | undefined;
  deleteAfter: string | null | undefined;
  rename: typeof renameWorkspace;
  exportData: typeof startExport;
};

function WorkspaceSettingsPage({ owner, workspaceId, name, logoId, deleteAfter, rename, exportData }: PageProps) {
  return (
    <>
      <ShellHeader title={TITLE} />
      <ShellContent>
        <SettingsPageColumn>
          <SettingsColumns
            side={
              <>
                {owner && <ExportData workspaceId={workspaceId} exportData={exportData} />}
                {owner && <DeleteWorkspace name={name} deleteAfter={deleteAfter} />}
                <LeaveWorkspace />
              </>
            }
          >
            <SettingsSection title="General" headingId="workspace-general-heading">
              <PictureField
                label="Logo"
                hint="Shown in the sidebar. The middle square of the file is used."
                name={name}
                target={{ kind: 'logo', workspaceId }}
                pictureId={logoId}
              />
              <WorkspaceRenameForm name={name} rename={rename} />
            </SettingsSection>
            {owner && <Files workspaceId={workspaceId} />}
          </SettingsColumns>
        </SettingsPageColumn>
      </ShellContent>
    </>
  );
}

/**
 * The name field and Save, as `RenameForm` makes them. The new name shows in the sidebar with the pull that follows
 * the save, and on other clients with theirs. The address and the issue IDs never change (D15), so they are not
 * editable here.
 */
function WorkspaceRenameForm({ name, rename }: { name: string; rename: typeof renameWorkspace }) {
  const engine = useSyncEngine();
  return (
    <RenameForm
      label="Workspace name"
      hint="Shown in the sidebar and in invitations. The address and issue IDs stay the same."
      name={name}
      rename={(value) => (engine ? rename(engine, value) : Promise.resolve({ kind: 'failed' }))}
      message={renameMessage}
      renamedToast="Workspace renamed"
      autoComplete="organization"
    />
  );
}

/** The workspace's files (#776), listed on request: most visits to the settings are for something else. */
function Files({ workspaceId }: { workspaceId: string }) {
  const { workspace } = useParams<{ workspace: string }>();
  const [shown, setShown] = useState(false);
  const headingId = useId();
  return (
    <SettingsSection
      title="Files"
      headingId={headingId}
      description="Everything attached to issues and documents, with the ones no text links to any more."
    >
      {shown ? (
        <div className={arrival}>
          <WorkspaceFiles workspaceId={workspaceId} workspace={workspace} />
        </div>
      ) : (
        <Button variant="secondary" className="self-start" onClick={() => setShown(true)}>
          Show files
        </Button>
      )}
    </SettingsSection>
  );
}

/**
 * "Export data" (#133, not prototyped): downloads the whole workspace as one JSON file (the format is in
 * docs/guides/workspace-export.md). It needs a connection, like the other things the server does for an owner: offline
 * the button stays focusable but `aria-disabled`, with the reason in a tooltip and beside it, and does nothing. The
 * file is built by the server while it downloads, so the toast says it started, not that it is done.
 */
function ExportData({ workspaceId, exportData }: { workspaceId: string; exportData: typeof startExport }) {
  const { unavailable } = useConnectionGuard();
  /** For a few seconds after a click: a second one would start a second export, which the server refuses (429). */
  const [started, setStarted] = useState(false);
  useEffect(() => {
    if (!started) return;
    const timer = setTimeout(() => setStarted(false), EXPORT_COOLDOWN_MS);
    return () => clearTimeout(timer);
  }, [started]);
  const noteId = useId();
  const headingId = useId();

  const button = (
    <Button
      type="button"
      variant="secondary"
      icon={IconDownload}
      aria-disabled={unavailable !== undefined || started}
      aria-describedby={unavailable ? noteId : undefined}
      onClick={() => {
        if (unavailable || started) return;
        exportData(workspaceId);
        setStarted(true);
        toast('Export requested. Your browser saves the file when it is ready.');
      }}
    >
      Export data
    </Button>
  );

  return (
    <SettingsSection
      title="Export data"
      headingId={headingId}
      description="Download everything in the workspace as one JSON file: people, teams, projects, labels, templates, every issue with its comments and Activity, and the attached files."
    >
      <div className="flex flex-col">
        <div className="self-start">{unavailable ? <Tooltip label={unavailable}>{button}</Tooltip> : button}</div>
        <Appear>
          {unavailable !== undefined && (
            <div className="motion-fold">
              <p id={noteId} className="m-0 pt-2 text-small text-text-tertiary">
                {unavailable}
              </p>
            </div>
          )}
        </Appear>
      </div>
    </SettingsSection>
  );
}

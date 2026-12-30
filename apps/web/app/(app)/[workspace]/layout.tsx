import { cookies } from 'next/headers';
// The parts most pages draw, so their chunks are the layout's and not copied into each page's (#774).
import '../../../components/shell-kit';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { AppShell } from '../../../components/app-shell';
import { AvatarPictures } from '../../../components/avatar-pictures';
import { DocumentJumpCommands } from '../../../components/command-menu-documents';
import { IssueJumpCommands } from '../../../components/command-menu-issues';
import { WorkspaceCommands } from '../../../components/command-menu-navigation';
import { CommandMenuProvider } from '../../../components/command-menu-provider';
import { CreateIssueProvider } from '../../../components/create-issue-provider';
import { KeptDialogs } from '../../../components/kept-dialogs';
import { LocalCopyGate } from '../../../components/local-copy-gate';
import { OwnChangeAnnouncer } from '../../../components/own-change-announcer';
import { RememberAppPage } from '../../../components/remember-app-page';
import { ShellShortcuts } from '../../../components/shell-shortcuts';
import { Sidebar } from '../../../components/sidebar';
import { SyncAnnouncer } from '../../../components/sync-announcer';
import { ViewDialogs } from '../../../components/view-dialogs';
import { DeletionNotice } from '../../../components/workspace-deletion';
import { isWorkspaceSlug } from '../../../lib/routes';
import {
  parseSidebarMode,
  parseSidebarWidth,
  SIDEBAR_MODE_COOKIE,
  SIDEBAR_WIDTH_COOKIE,
} from '../../../lib/sidebar-state';
import { SyncProvider } from '../../../lib/sync/provider';

/**
 * Shell C around every page of a workspace (#169). A segment that can't be a workspace slug is Not found
 * outside the shell: there is no workspace to show a sidebar for.
 *
 * The sidebar's mode and width are remembered per browser in cookies (#170), read here so the first
 * render is already in that state: no flash and no hydration mismatch.
 *
 * `SyncProvider` opens the workspace's local copy and starts sync (#167); a new workspace mounts a new one.
 * `LocalCopyGate` takes the pages' place when there is no local copy to show (#580).
 * `CreateIssueProvider` is the create issue form, opened by `C` and the Create issue buttons (#105).
 * `KeptDialogs` opens the create project and team dialogs again after a load the app made under them (#632).
 * `ViewDialogs` draws the rename, delete, share and save dialogs of the saved views.
 * `CommandMenuProvider` is the command menu, opened by `⌘K`; `WorkspaceCommands` fills it with the pages (#193) and `IssueJumpCommands` with the issues (#195).
 * `RememberAppPage` notes where the person was, for "Back to app" in the settings.
 * `ShellShortcuts` is `?` and the `G` and `O` sequences (#699).
 */
export default async function WorkspaceLayout({ children, params }: LayoutProps<'/[workspace]'>) {
  const { workspace } = await params;
  if (!isWorkspaceSlug(workspace)) notFound();
  const jar = await cookies();

  return (
    <SyncProvider key={workspace} workspace={workspace}>
      <LocalCopyGate>
        <AvatarPictures>
          <CreateIssueProvider workspace={workspace}>
            <CommandMenuProvider>
              <SyncAnnouncer />
              <OwnChangeAnnouncer />
              <WorkspaceCommands workspace={workspace} />
              <IssueJumpCommands workspace={workspace} />
              <DocumentJumpCommands workspace={workspace} />
              <ShellShortcuts workspace={workspace} />
              <Suspense>
                <RememberAppPage workspace={workspace} />
              </Suspense>
              <KeptDialogs workspace={workspace} />
              <ViewDialogs workspace={workspace} />
              <AppShell
                sidebar={<Sidebar workspace={workspace} />}
                sidebarMode={parseSidebarMode(jar.get(SIDEBAR_MODE_COOKIE)?.value)}
                sidebarWidth={parseSidebarWidth(jar.get(SIDEBAR_WIDTH_COOKIE)?.value)}
              >
                <DeletionNotice />
                {children}
              </AppShell>
            </CommandMenuProvider>
          </CreateIssueProvider>
        </AvatarPictures>
      </LocalCopyGate>
    </SyncProvider>
  );
}

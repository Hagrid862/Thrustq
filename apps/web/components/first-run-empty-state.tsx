'use client';

import { isWorkspaceAdmin } from '@thrustq/shared';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { routes } from '../lib/routes';
import { useQuery, useWorkspaceRole } from '../lib/store';
import { useSyncIdentity } from '../lib/sync/provider';
import { useCreateIssue } from './create-issue-provider';
import { EmptyState } from './empty-state';
import { LazyCreateProjectDialog } from './lazy-create-dialogs';

type Props = {
  /** The workspace slug from the address. */
  workspace: string;
  /** The project in the address: the Triage project of the first team, which the dialog starts with. */
  prefix: string;
};

/**
 * The first-run empty state of the Triage project (F1 step 7) with its Create project button wired (#181): the
 * button opens the create project dialog for this project's team, and a new project opens at its address. Only
 * owners get the button (F5), so the one who created the workspace has it and an invited person doesn't. Create
 * issue opens the create issue form (#105).
 */
export function FirstRunEmptyState({ workspace, prefix }: Props) {
  const router = useRouter();
  const createIssue = useCreateIssue();
  const identity = useSyncIdentity();
  const manages = isWorkspaceAdmin(useWorkspaceRole(identity?.userId));
  const teamId = useQuery(`team-of-prefix:${prefix}`, (query) => {
    const projectId = query.lookup('projectByPrefix', prefix);
    return projectId ? query.row('project', projectId)?.team_id : undefined;
  });
  const [open, setOpen] = useState(false);
  // The button is gone once the dialog opens it, so focus goes back to the page, not to a detached element.
  const returnFocus = useRef<HTMLElement | null>(null);

  return (
    <>
      <EmptyState
        kind="first-run"
        onCreateIssue={() => createIssue.open()}
        onCreateProject={
          manages
            ? () => {
                returnFocus.current = document.activeElement as HTMLElement | null;
                setOpen(true);
              }
            : undefined
        }
      />
      {manages && (
        <LazyCreateProjectDialog
          open={open}
          onOpenChange={setOpen}
          teamId={teamId}
          returnFocus={returnFocus}
          onCreated={(created) => router.push(routes.project(workspace, created))}
        />
      )}
    </>
  );
}

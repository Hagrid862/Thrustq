'use client';

import { type IssuePriority, type IssueStatus, isEstimateOnScale } from '@thrustq/shared';
import { usePathname, useRouter } from 'next/navigation';
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  assigneeAfterMove,
  canPickProject,
  type Draft,
  defaultProject,
  emptyDraft,
  forgetCreateDraft,
  NO_TEAM_NOTICE,
  readKeptCreateDraft,
  readLastProject,
  STILL_LOADING_NOTICE,
} from '../lib/issue/create-issue';
import { useIssueMutation } from '../lib/issue/use-issue-mutation';
import { routes } from '../lib/routes';
import { useShortcut } from '../lib/shortcuts/hooks';
import { parseIssueKey, Query, useStore, useStoreStatus } from '../lib/store';
import { useNoWorkspaceAccess, useSyncIdentity, useSyncStatus } from '../lib/sync/provider';
import { useCannotEditText } from '../lib/sync/use-needs-connection-text';
import { getToasts, toast } from '../lib/toast';
import { CreateIssueDialog } from './create-issue-dialog';

/** What a button or column header may ask for when it opens the form. */
export type CreateIssueOptions = {
  /** A project to start in (the project page's own button); it must be one the person can see. */
  projectId?: string;
  /** A status to start with: the "+" on a board column header sets its column (F7). */
  status?: IssueStatus;
  /** A status of the project's team inside `status` (#714). */
  statusId?: string;
  /** What a group's "+" starts with when the page groups by something else than status (#694). */
  priority?: IssuePriority;
  assigneeId?: string;
  labelIds?: readonly string[];
  /** A cycle to start in (a cycle page's own buttons, #427). It must be a cycle of the team that owns the project. */
  cycleId?: string;
  /** The estimate of a group's "+" (#775), kept where the project's team has it on its scale. */
  estimate?: number;
};

type CreateIssue = { open: (options?: CreateIssueOptions) => void };

const CreateIssueContext = createContext<CreateIssue>({ open: () => {} });

/**
 * Opens the create issue form: for the sidebar button, the first-run and project empty states, and the command menu
 * later. Without a `CreateIssueProvider` around it, it does nothing.
 */
export function useCreateIssue(): CreateIssue {
  return useContext(CreateIssueContext);
}

const NO_ACCESS_TEXT = 'This workspace doesn’t exist, or you don’t have access to it.';

/** A refusal still on screen is not raised again: pressing `C` over and over stacks nothing (#689). */
function sayOnce(text: string) {
  if (!getToasts().some((entry) => entry.text === text && !entry.leaving)) toast(text);
}

/** The project the address names: a project's page, or an issue's page by its ID (`/{workspace}/issue/WEB-42`). */
export function openProjectPrefix(pathname: string | null, workspace: string): string | null {
  let parts: string[];
  try {
    parts = (pathname ?? '').split('/').filter(Boolean).map(decodeURIComponent);
  } catch {
    return null;
  }
  if (parts[0] !== workspace) return null;
  if (parts[1] === 'project' && parts[2] && parts.length === 3) return parts[2];
  if (parts[1] === 'issue' && parts[2]) return parseIssueKey(parts[2])?.prefix ?? null;
  return null;
}

/**
 * The create issue form for the whole workspace (F6, F7, #105): the `C` key and every Create issue button open it
 * through `useCreateIssue`. It works out the project the issue goes to (F7: the open project, then the last one used,
 * then the first team's Triage) and tells someone in no team why there is nothing to create in. The form itself is
 * `CreateIssueDialog`, mounted anew for every opening so it starts empty.
 */
export function CreateIssueProvider({ workspace, children }: { workspace: string; children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const store = useStore();
  const identity = useSyncIdentity();
  /** The person the copy last had: a copy taken off screen while the form is open still names whose it is. */
  const owner = useRef(identity);
  if (identity) owner.current = identity;
  const { canEdit } = useIssueMutation();
  const { hasCopy } = useSyncStatus();
  const cannotEdit = useCannotEditText();
  const noAccess = useNoWorkspaceAccess();
  const storeStatus = useStoreStatus();
  const [session, setSession] = useState<{ id: number; open: boolean; initial: Draft; restored?: Draft } | null>(null);

  // The page loaded again while the form was open (#601, #632): it opens again with what it held, once there is a copy
  // to show its project from. A project the person can no longer see gives way to the one a new issue would get.
  useEffect(() => {
    if (!identity || !canEdit || !hasCopy || storeStatus !== 'ready' || session) return;
    const kept = readKeptCreateDraft(identity);
    if (!kept) return;
    const query = new Query(store);
    const project = canPickProject(query, identity.userId, kept.projectId)
      ? query.row('project', kept.projectId)
      : defaultProject(query, identity.userId, { lastProjectId: readLastProject(identity.workspaceId) });
    // No project at all (yet): the form stays kept.
    if (!project) return;
    forgetCreateDraft(identity);
    const cycleId = kept.cycleId && query.row('cycle', kept.cycleId)?.team_id === project.team_id ? kept.cycleId : null;
    // A parent is in the project the issue goes to.
    const parentId =
      kept.parentId && query.row('issue', kept.parentId)?.project_id === project.id ? kept.parentId : null;
    const milestoneId =
      kept.milestoneId && query.row('milestone', kept.milestoneId)?.project_id === project.id ? kept.milestoneId : null;
    setSession({
      id: 1,
      open: true,
      initial: emptyDraft(project.id),
      restored: { ...kept, projectId: project.id, cycleId, parentId, milestoneId },
    });
  }, [identity, canEdit, hasCopy, storeStatus, session, store]);

  const open = useCallback(
    (options: CreateIssueOptions = {}) => {
      if (session?.open) return;
      // Also with no copy on this device and no answer to the session check yet: whoever asks is told why (#680).
      if (!identity || !canEdit) {
        sayOnce(noAccess ? NO_ACCESS_TEXT : cannotEdit);
        return;
      }
      const query = new Query(store);
      const chosen =
        options.projectId && canPickProject(query, identity.userId, options.projectId) ? options.projectId : null;
      const cycle = options.cycleId ? query.row('cycle', options.cycleId) : undefined;
      let project = chosen
        ? query.row('project', chosen)
        : defaultProject(query, identity.userId, {
            openProjectPrefix: openProjectPrefix(pathname, workspace),
            lastProjectId: readLastProject(identity.workspaceId),
          });
      // A cycle group on My issues names no project: the new issue goes to the cycle's team, so it keeps the cycle (#694).
      if (!chosen && cycle && project?.team_id !== cycle.team_id) {
        const triage = query.row('team', cycle.team_id)?.default_project_id;
        if (triage && canPickProject(query, identity.userId, triage)) project = query.row('project', triage);
      }
      if (!project) {
        // On a new device the first sync is still bringing the teams: an empty copy says nothing about membership yet.
        sayOnce(storeStatus === 'loading' || !hasCopy ? STILL_LOADING_NOTICE : NO_TEAM_NOTICE);
        return;
      }
      const scale = query.row('team', project.team_id)?.estimate_scale ?? 'none';
      const estimate = options.estimate && isEstimateOnScale(scale, options.estimate) ? options.estimate : null;
      // P2: only a cycle of the project's team. A cycle the person can't see, or another team's, is left off.
      const cycleId = cycle && cycle.team_id === project.team_id ? cycle.id : null;
      setSession({
        id: (session?.id ?? 0) + 1,
        open: true,
        initial: {
          ...emptyDraft(project.id, options.status, cycleId),
          ...(options.statusId ? { statusId: options.statusId } : {}),
          priority: options.priority ?? 'none',
          estimate,
          // Only someone who can see the project can be given it (F6).
          assigneeId: assigneeAfterMove(query, project.id, options.assigneeId ?? null),
          labelIds: options.labelIds ?? [],
        },
      });
    },
    [identity, noAccess, cannotEdit, canEdit, store, storeStatus, hasCopy, pathname, workspace, session],
  );

  useShortcut('create-issue', () => open());

  const value = useMemo(() => ({ open }), [open]);

  return (
    <CreateIssueContext.Provider value={value}>
      {children}
      {session && (
        <CreateIssueDialog
          key={session.id}
          open={session.open}
          onOpenChange={(next) => {
            // Created or discarded: nothing of it is to come back after a reload.
            if (!next && owner.current) forgetCreateDraft(owner.current);
            setSession((current) => current && { ...current, open: next });
          }}
          initial={session.initial}
          restored={session.restored}
          onOpenIssue={(key, issueId) => router.push(routes.issue(workspace, key ?? issueId))}
        />
      )}
    </CreateIssueContext.Provider>
  );
}

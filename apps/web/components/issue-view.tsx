'use client';

import type { SyncRow } from '@thrustq/shared';
import Link from 'next/link';
import { useEffect } from 'react';
import { useMarkSeenOnOpen } from '../lib/assignment/use-mark-seen';
import { issueKey } from '../lib/issue/issue-key';
import { recordRecentIssue } from '../lib/issue/recent';
import { useCanonicalIssueAddress } from '../lib/issue/use-canonical-issue-address';
import { useIssuePage } from '../lib/issue/use-issue-page';
import { routes } from '../lib/routes';
import { useRow } from '../lib/store';
import { useSyncIdentity } from '../lib/sync/provider';
import { ArchivedIssueBanner } from './archived-issue-banner';
import { Delayed } from './delayed';
import { FavoriteButton } from './favorite-button';
import { IssueCommands } from './issue-commands';
import { IssueComments } from './issue-comments';
import { IssueDescription } from './issue-description';
import { IssueGitLinks } from './issue-git-links';
import { IssueHeaderRow } from './issue-header-row';
import { IssueParentLink } from './issue-parent-link';
import { IssueProperties } from './issue-properties';
import { IssueRelations } from './issue-relations';
import { IssueSubIssues } from './issue-sub-issues';
import { IssueTitle } from './issue-title';
import { IssueTrailNav } from './issue-trail-nav';
import { DescriptionReactions } from './reactions';
import { ShellContent } from './shell-content';
import { ShellHeader } from './shell-header';
import { ShellNotFound } from './shell-not-found';
import { SkeletonRow } from './skeleton-row';
import { TriageActions } from './triage-actions';

type Props = {
  workspace: string;
  /** The issue's address segment: its ID (`WEB-42`) or its UUID. */
  issueRef: string;
};

/**
 * The issue view (F9, `[ISSUE]`, #187), from the local copy: the header with the breadcrumb, the ID row with the "⋯"
 * menu, the editable title, the description and, in a column of its own, the properties.
 *
 * Not found is the shell's, for an issue that doesn't exist, one in a project the person can't see, an unknown ID, and
 * one that a pull takes away while it is open: the same page for all, so nothing says whether the issue exists. While
 * the copy is still being read or hasn't had its first pull, a skeleton shows after 150 ms. An address by UUID or by an
 * old ID is replaced by the current ID (#114).
 */
export function IssueView({ workspace, issueRef }: Props) {
  const { presence, issue, canonicalRef } = useIssuePage(issueRef);
  useCanonicalIssueAddress(workspace, canonicalRef);
  if (presence === 'missing') return <ShellNotFound />;
  if (presence === 'loading' || !issue) return <IssueSkeleton />;
  return <IssuePage key={issue.id} workspace={workspace} issue={issue} />;
}

/**
 * The page layout: the main column up to 760, then 20, the 1 px divider, 20 more and the 280 px properties column
 * (layout.md); one column below 1024. The 301 px is the divider, its 20 px of padding and the 280. The card's 32 px
 * side padding is outside the 1081 px page.
 */
const grid =
  'mx-auto grid w-full max-w-[1145px] grid-cols-1 gap-x-20 gap-y-16 px-32 py-24 max-md:gap-y-12 max-md:px-16 max-md:py-12 lg:grid-cols-[minmax(0,760px)_301px]';

function IssuePage({ workspace, issue }: { workspace: string; issue: SyncRow<'issue'> }) {
  const project = useRow('project', issue.project_id);
  const team = useRow('team', project?.team_id);
  useMarkSeenOnOpen(issue.id);
  // For "Recently viewed" in the command menu (#699).
  const identity = useSyncIdentity();
  useEffect(() => {
    if (identity) recordRecentIssue(identity.workspaceId, identity.userId, issue.id);
  }, [identity, issue.id]);
  const key = project ? issueKey(project.prefix, issue) : 'Issue';

  return (
    <>
      <IssueCommands issueId={issue.id} workspace={workspace} />
      <ShellHeader
        actions={
          <>
            <FavoriteButton kind="issue" targetId={issue.id} />
            <IssueTrailNav workspace={workspace} issueId={issue.id} />
          </>
        }
        breadcrumb={
          <nav aria-label="Breadcrumb">
            <ol className="flex min-w-0 items-center gap-4 text-body text-text-secondary">
              {team && (
                <li className="flex min-w-0 items-center gap-4">
                  <Link
                    href={routes.team(workspace, team.id)}
                    className="truncate rounded-4 px-4 hover:bg-surface-hover max-md:-mx-4 max-md:-my-14 max-md:px-8 max-md:py-14"
                  >
                    {team.name}
                  </Link>
                  <span aria-hidden>/</span>
                </li>
              )}
              {project && (
                <li className="min-w-0">
                  <Link
                    href={routes.project(workspace, project.prefix)}
                    className="block truncate rounded-4 px-4 hover:bg-surface-hover max-md:-mx-4 max-md:-my-14 max-md:px-8 max-md:py-14"
                  >
                    {project.name}
                  </Link>
                </li>
              )}
            </ol>
          </nav>
        }
      />
      <ShellContent>
        <div className={grid}>
          <div className="flex flex-col gap-16 lg:col-start-1">
            <IssueHeaderRow issueId={issue.id} issueKey={key} workspace={workspace} />
            <ArchivedIssueBanner issue={issue} />
            <IssueParentLink issue={issue} workspace={workspace} />
            <IssueTitle issueId={issue.id} title={issue.title} />
            <TriageActions issueId={issue.id} />
          </div>
          <IssueProperties
            issue={issue}
            workspace={workspace}
            className="lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:self-start lg:rounded-8 lg:border lg:border-transparent lg:bg-surface-raised lg:p-8 lg:shadow-card"
          />
          <div className="lg:col-start-1">
            <IssueDescription issue={issue} />
            <DescriptionReactions issueId={issue.id} />
          </div>
          <div className="flex flex-col gap-16 lg:col-start-1">
            <IssueSubIssues issue={issue} workspace={workspace} />
            <IssueRelations issue={issue} workspace={workspace} />
            <IssueGitLinks issueId={issue.id} />
          </div>
          <div className="mt-16 lg:col-start-1">
            <IssueComments issue={issue} />
          </div>
        </div>
      </ShellContent>
    </>
  );
}

/** Loading reuses `skeleton/row` in both columns (prototype). */
function IssueSkeleton() {
  return (
    <>
      <ShellHeader />
      <ShellContent>
        <div aria-busy="true" className={grid}>
          <Delayed>
            <div aria-hidden className="flex flex-col gap-8 lg:col-start-1">
              <SkeletonRow title="short" />
              <SkeletonRow title="long" />
              <SkeletonRow title="medium" />
            </div>
            <div
              aria-hidden
              className="flex flex-col lg:col-start-2 lg:self-start lg:rounded-8 lg:border lg:border-transparent lg:bg-surface-raised lg:p-8 lg:shadow-card"
            >
              <SkeletonRow title="short" />
              <SkeletonRow title="short" />
              <SkeletonRow title="short" />
            </div>
          </Delayed>
        </div>
      </ShellContent>
    </>
  );
}

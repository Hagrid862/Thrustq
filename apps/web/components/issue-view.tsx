'use client';

import type { SyncRow } from '@thrustq/shared';
import Link from 'next/link';
import { useEffect } from 'react';
import { useMarkSeenOnOpen } from '../lib/assignment/use-mark-seen';
import { cx } from '../lib/cx';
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
 * The page layout: the main column (text up to 760) and, at the right edge of the content card, the 300 px tile of the
 * properties, which stays in view while the page scrolls (lurt.md). One column below 1024, with the tile under the
 * title. The last row takes the height that is left, so a tile taller than the text doesn't space the text out.
 */
const grid =
  'grid min-h-full grid-cols-1 content-start items-start lg:grid-cols-[minmax(0,1fr)_300px] lg:grid-rows-[auto_auto_auto_1fr] lg:gap-x-2';
/** A part of the main column: 760 of text and its padding, centred in what the tile leaves. */
const column = 'w-full max-w-202 justify-self-center px-6 max-md:px-2 lg:col-start-1';
/** Where the tile stands. As tall as its rows, and on a low window it scrolls by itself. */
const aside =
  'w-full max-w-202 justify-self-center max-lg:px-6 max-lg:pt-4 max-md:px-2 lg:sticky lg:top-0 lg:col-start-2 lg:row-span-4 lg:row-start-1';
const tile = 'lg:max-h-[calc(100dvh-96px)] lg:overflow-y-auto';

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
            <ol className="flex min-w-0 items-center gap-1 text-body text-text-secondary">
              {team && (
                <li className="flex min-w-0 items-center gap-1">
                  <Link
                    href={routes.team(workspace, team.id)}
                    className="truncate rounded-xs px-1 hover:bg-surface-hover max-md:-mx-1 max-md:-my-3.5 max-md:px-2 max-md:py-3.5"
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
                    className="block truncate rounded-xs px-1 hover:bg-surface-hover max-md:-mx-1 max-md:-my-3.5 max-md:px-2 max-md:py-3.5"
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
          {/* No gaps: what comes and goes here carries its own space, so it folds with it. */}
          <div className={cx(column, 'flex flex-col pt-4 max-md:pt-1')}>
            <IssueHeaderRow issueId={issue.id} issueKey={key} workspace={workspace} />
            <ArchivedIssueBanner issue={issue} />
            <IssueParentLink issue={issue} workspace={workspace} />
            <div className="pt-4">
              <IssueTitle issueId={issue.id} title={issue.title} />
            </div>
            <TriageActions issueId={issue.id} fold className="pt-4" />
          </div>
          <div className={aside}>
            <IssueProperties issue={issue} workspace={workspace} className={tile} />
          </div>
          <div className={cx(column, 'pt-4')}>
            <IssueDescription issue={issue} footer={<DescriptionReactions issueId={issue.id} />} />
          </div>
          <div className={column}>
            <IssueSubIssues issue={issue} workspace={workspace} />
            <IssueRelations issue={issue} workspace={workspace} />
            <IssueGitLinks issueId={issue.id} />
          </div>
          <div className={cx(column, 'pt-6 pb-6')}>
            <IssueComments issue={issue} />
          </div>
        </div>
      </ShellContent>
    </>
  );
}

/** Loading reuses `skeleton/row` in the column and in the tile (prototype). */
function IssueSkeleton() {
  return (
    <>
      <ShellHeader />
      <ShellContent>
        <div aria-busy="true" className={grid}>
          <Delayed>
            <div aria-hidden className={cx(column, 'flex flex-col gap-2 pt-4')}>
              <SkeletonRow title="short" />
              <SkeletonRow title="long" />
              <SkeletonRow title="medium" />
            </div>
            <div aria-hidden className={aside}>
              <div className="flex flex-col gap-2 rounded-lg bg-surface-group-header p-2">
                <SkeletonRow title="short" />
                <SkeletonRow title="short" />
                <SkeletonRow title="short" />
              </div>
            </div>
          </Delayed>
        </div>
      </ShellContent>
    </>
  );
}

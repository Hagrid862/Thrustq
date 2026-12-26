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
import { headerCrumb, headerCrumbSlash } from './header-link';
import { InboxCrumb, useOpenedFromInbox } from './inbox-crumb';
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
import { detailColumnClass, detailGridClass, propertyCardClass } from './property-list';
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
 * The page layout (layout.md): `property-list`'s grid, with rows so the card stands beside all the blocks. From 1024 the
 * properties card is docked to the right, as far from the content card's right edge as from its top.
 */
const grid = cx(detailGridClass, 'lg:grid-rows-[auto_auto_auto_1fr]');

const mainColumn = detailColumnClass;

function IssuePage({ workspace, issue }: { workspace: string; issue: SyncRow<'issue'> }) {
  const project = useRow('project', issue.project_id);
  const team = useRow('team', project?.team_id);
  useMarkSeenOnOpen(issue.id);
  const fromInbox = useOpenedFromInbox(workspace);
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
            <ol className="flex min-w-0 items-baseline text-header-title">
              {fromInbox && <InboxCrumb workspace={workspace} />}
              {team && (
                // A phone has no room for both the way back and the team.
                <li className={cx('flex min-w-0 items-baseline', fromInbox && 'max-md:hidden')}>
                  <Link href={routes.team(workspace, team.id)} className={headerCrumb}>
                    {team.name}
                  </Link>
                  <span aria-hidden className={headerCrumbSlash}>
                    /
                  </span>
                </li>
              )}
              {project && (
                <li className="flex min-w-0 items-baseline">
                  <Link href={routes.project(workspace, project.prefix)} className={headerCrumb}>
                    {project.name}
                  </Link>
                </li>
              )}
            </ol>
          </nav>
        }
      />
      {/* The room the composer's row takes under its text, so the row is in view while typing at the foot. */}
      <ShellContent className="scroll-pb-64">
        <div className={grid}>
          <div className={cx('flex flex-col gap-16', mainColumn)}>
            <IssueHeaderRow issueId={issue.id} issueKey={key} workspace={workspace} />
            <ArchivedIssueBanner issue={issue} />
            <IssueParentLink issue={issue} workspace={workspace} />
            <IssueTitle issueId={issue.id} title={issue.title} />
            <TriageActions issueId={issue.id} />
          </div>
          <IssueProperties issue={issue} className={cx(propertyCardClass, 'lg:row-span-4')} />
          {/* On a phone the text stands off the properties card above it as far as the card does from the title. */}
          <div className={cx(mainColumn, 'max-md:mt-8')}>
            <IssueDescription issue={issue} />
          </div>
          <div className={cx('flex flex-col gap-16 empty:hidden', mainColumn)}>
            <IssueSubIssues issue={issue} workspace={workspace} />
            <IssueRelations issue={issue} workspace={workspace} />
            <IssueGitLinks issueId={issue.id} />
          </div>
          <div className={cx('mt-16', mainColumn)}>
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
            <div aria-hidden className={cx('flex flex-col gap-8', mainColumn)}>
              <SkeletonRow title="short" />
              <SkeletonRow title="long" />
              <SkeletonRow title="medium" />
            </div>
            <div aria-hidden className={cx('flex flex-col', propertyCardClass)}>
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

'use client';

import { IconClockHour4, IconSearch } from '@tabler/icons-react';
import { hasIssueNumber, type MatchRange } from '@thrustq/shared';
import { usePathname, useRouter } from 'next/navigation';
import { useMemo, useSyncExternalStore } from 'react';
import type { Command, CommandSource, CommandStep } from '../lib/command-menu/commands';
import { issueKey } from '../lib/issue/issue-key';
import { recentIssueIds, subscribeToRecentIssues } from '../lib/issue/recent';
import { ISSUE_JUMP_LIMIT, searchIssues } from '../lib/issue/search';
import { routes } from '../lib/routes';
import { addRecentSearch, useRecentSearches } from '../lib/search/recent';
import { useShortcut } from '../lib/shortcuts/hooks';
import { canSeeProject, Query, selectWorkspaceRole, useQuery, useStore, useStorePartial } from '../lib/store';
import { useSyncIdentity } from '../lib/sync/provider';
import { useCommandMenu, useProvideIssueSearch, useRegisterCommands } from './command-menu-provider';
import { IssueStatusIcon } from './issue-status-icon';

/** Said before a snippet that is from a comment; it is no match, so the marks of the snippet move past it. */
const COMMENT_LABEL = 'Comment: ';

const shifted = (ranges: readonly MatchRange[], by: number): MatchRange[] =>
  ranges.map(({ start, end }) => ({ start: start + by, end: end + by }));

/** How many of the issues opened last the empty menu lists. */
const RECENT_SHOWN = 5;
const NO_IDS: readonly string[] = [];

/**
 * The commands of "Recently viewed" (#699): the issues the person opened last that are in the local copy and visible to
 * them, without the one that is open. Listed only while nothing is typed.
 */
function useRecentCommands(workspace: string): Command[] {
  const router = useRouter();
  const identity = useSyncIdentity();
  const openRef = usePathname()?.split(`/${workspace}/issue/`)[1];
  const ids = useSyncExternalStore(
    subscribeToRecentIssues,
    () => (identity ? recentIssueIds(identity.workspaceId, identity.userId) : NO_IDS),
    () => NO_IDS,
  );
  const userId = identity?.userId;
  const recent = useQuery(`recent:${userId}:${openRef}:${ids.join()}`, (query) => {
    if (!userId) return [];
    const role = selectWorkspaceRole(query, userId);
    return ids
      .flatMap((id) => {
        const issue = query.row('issue', id);
        const project = issue && query.row('project', issue.project_id);
        if (!issue || !project || !canSeeProject(query, project, userId, role)) return [];
        const key = issueKey(project.prefix, issue);
        const ref = hasIssueNumber(issue) ? key : issue.id;
        const { project_id, status, status_id } = issue;
        return ref === openRef ? [] : [{ id, key, ref, title: issue.title, project_id, status, status_id }];
      })
      .slice(0, RECENT_SHOWN);
  });
  return useMemo(
    () =>
      recent.map(({ id, key, ref, title, ...issue }) => ({
        id: `recent:${id}`,
        title,
        reference: key,
        group: 'recent' as const,
        leading: <IssueStatusIcon issue={issue} />,
        idleOnly: true,
        run: (context) => {
          context.close();
          router.push(routes.issue(workspace, ref));
        },
      })),
    [recent, router, workspace],
  );
}

/**
 * Finds issues in the command menu (F11, F12, #195, #118), from one search over the local copy (`searchIssues`).
 *
 * - `⌘K`: once something is typed, the issues whose title or ID match are listed under "Issues" (status icon, ID,
 *   title), and `Enter` opens the issue.
 * - `/` (or "Search issues" in the menu) opens the menu inside a search step: the input is "Search issues…" and only
 *   issues are listed, results as you type; when there are more than the menu lists, "See all results" (the search
 *   page) comes last. Before typing it lists the issues opened last and the recent searches. `Esc` closes it.
 * - An old ID (the issue moved to another project, D4) finds the issue too, shown as `WEB-9`, the title and
 *   "moved to API-7"; `Enter` opens it by its current ID.
 * - Words that only the description or a comment has find the issue too, below the title and ID matches, with the
 *   snippet around the match after the title ("Comment: …" when it is in a comment) (#131).
 * - The typed words are marked in the title and in the snippet (`<mark>`, #460).
 *
 * The search reads the copy when the query changes, so it works offline and lists what the person may see and no more;
 * it lists at most `ISSUE_JUMP_LIMIT` issues, because the menu's list isn't virtualized. An issue the server hasn't
 * numbered yet opens by its UUID, like the list does. Renders nothing.
 */
export function IssueJumpCommands({ workspace }: { workspace: string }) {
  const router = useRouter();
  const store = useStore();
  const identity = useSyncIdentity();
  const userId = identity?.userId ?? null;
  const workspaceId = identity?.workspaceId ?? null;
  const menu = useCommandMenu();
  // An open search looks again once comments and old IDs are read from the local copy.
  const partial = useStorePartial();

  // biome-ignore lint/correctness/useExhaustiveDependencies: `partial` is not read: a new `find` runs the search again.
  const find = useMemo<((text: string, onFound?: (count: number) => void) => Command[]) | null>(() => {
    if (!userId) return null;
    const remember = (text: string) => {
      if (workspaceId) addRecentSearch({ userId, workspaceId }, text);
    };
    return (text, onFound) =>
      searchIssues(new Query(store), userId, text, { onFound }).map(
        ({ issue, key, movedFrom, match, titleRanges }) => ({
          id: `issue:${issue.id}`,
          title: issue.title,
          titleRanges,
          // An old ID is what was typed, so it shows first; where the issue lives now follows the title.
          reference: movedFrom ?? key,
          description: movedFrom
            ? `moved to ${key}`
            : match && (match.field === 'comment' ? `${COMMENT_LABEL}${match.snippet}` : match.snippet),
          descriptionRanges:
            match && match.field === 'comment' ? shifted(match.ranges, COMMENT_LABEL.length) : match?.ranges,
          group: 'issues',
          leading: <IssueStatusIcon issue={issue} />,
          run: (context) => {
            remember(text);
            context.close();
            router.push(routes.issue(workspace, hasIssueNumber(issue) ? key : issue.id));
          },
        }),
      );
  }, [store, userId, workspaceId, workspace, router, partial]);

  const recent = useRecentCommands(workspace);

  // The `/` step: the issues opened last and the recent searches while nothing is typed, then the issues, and the way to the search page (#706)
  // when there are more than the menu lists.
  const owner = useMemo(() => (userId && workspaceId ? { userId, workspaceId } : null), [userId, workspaceId]);
  const searches = useRecentSearches(owner);
  const searchStep = useMemo<CommandStep | null>(() => {
    if (!find) return null;
    const openPage = (id: string, title: string, group: Command['group'], text: string): Command => ({
      id,
      title,
      group,
      icon: group === 'searches' ? IconClockHour4 : IconSearch,
      run: (menu) => {
        if (owner) addRecentSearch(owner, text);
        menu.close();
        router.push(`${routes.search(workspace)}?q=${encodeURIComponent(text)}`);
      },
    });
    return {
      title: 'Search issues',
      placeholder: 'Search issues…',
      commands: [...recent, ...searches.map((text) => openPage(`recent-search:${text}`, text, 'searches', text))],
      search: (text) => {
        let total = 0;
        const hits = find(text, (count) => {
          total = count;
        });
        if (total <= ISSUE_JUMP_LIMIT) return hits;
        return [...hits, openPage('search-page', `See all ${total} results`, 'issues', text)];
      },
    };
  }, [find, searches, recent, owner, router, workspace]);

  const source = useMemo<CommandSource | null>(() => {
    if (!find || !searchStep) return null;
    return {
      id: 'issue-jump',
      commands: [
        {
          id: 'search-issues',
          title: 'Search issues',
          group: 'actions',
          icon: IconSearch,
          shortcut: 'search',
          keywords: ['find', 'issue'],
          // Typing the words of an issue's title must not put this above it: `Enter` would open the step.
          idleOnly: true,
          opensStep: true,
          run: () => searchStep,
        },
        ...recent,
      ],
      search: find,
    };
  }, [find, searchStep, recent]);

  // `/` types a character, so it never fires inside a field: it can't be pressed in the open menu's input.
  useShortcut('search', () => searchStep && menu.open({ step: searchStep }), { enabled: searchStep !== null });

  // The sidebar's "Search issues…" row opens the same step (phones have no `/`).
  useProvideIssueSearch(searchStep);
  useRegisterCommands(source);
  return null;
}

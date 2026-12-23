'use client';

import { IconChevronDown, IconChevronUp } from '@tabler/icons-react';
import { hasIssueNumber } from '@thrustq/shared';
import { useRouter } from 'next/navigation';
import { useCallback, useMemo } from 'react';
import { issueKey } from '../lib/issue/issue-key';
import { issueTrail } from '../lib/issue/trail';
import { routes } from '../lib/routes';
import { useShortcut } from '../lib/shortcuts/hooks';
import { Query, useQuery, useStore } from '../lib/store';
import { useSyncIdentity } from '../lib/sync/provider';
import { IconButton } from './icon-button';

/** The button that was used to get to the next page: the page is new for each issue, so its focus is given back. */
let refocus: string | null = null;

/**
 * Previous and next issue on the issue page (#699), through the last list or board on screen: two buttons with the
 * place between them ("3 / 12"), and `K` / `J`. Nothing when the issue is not in it. The page is replaced, so `Esc` and
 * the browser's back still return to the list.
 */
export function IssueTrailNav({ workspace, issueId }: { workspace: string; issueId: string }) {
  const router = useRouter();
  const store = useStore();
  const identity = useSyncIdentity();
  const workspaceId = identity?.workspaceId;
  const userId = identity?.userId;
  const trail = useMemo(() => (workspaceId && userId ? issueTrail(workspaceId, userId) : []), [workspaceId, userId]);
  // An issue that left the copy (moved out of sight, say) is stepped over.
  const present = useQuery(`trail:${trail.join()}`, (query) => trail.filter((id) => query.row('issue', id)));
  const index = present.indexOf(issueId);
  const previous = index > 0 ? present[index - 1] : undefined;
  const next = index >= 0 ? present[index + 1] : undefined;

  const open = (id: string | undefined) => {
    if (!id) return false;
    const query = new Query(store);
    const issue = query.row('issue', id);
    const project = issue && query.row('project', issue.project_id);
    if (!issue || !project) return false;
    router.replace(routes.issue(workspace, hasIssueNumber(issue) ? issueKey(project.prefix, issue) : issue.id));
  };
  const press = (label: string, id: string | undefined) => {
    if (id && document.activeElement?.getAttribute('aria-label') === label) refocus = label;
    open(id);
  };
  const restoreFocus = useCallback((node: HTMLElement | null) => {
    if (!node || !refocus) return;
    node.querySelector<HTMLElement>(`[aria-label="${refocus}"]`)?.focus();
    refocus = null;
  }, []);
  useShortcut('issue.previous', () => open(previous), { enabled: previous !== undefined });
  useShortcut('issue.next', () => open(next), { enabled: next !== undefined });

  if (index < 0 || present.length < 2) return null;
  return (
    <nav ref={restoreFocus} aria-label="Previous and next issue" className="flex items-center gap-4">
      <span className="text-small text-text-tertiary tabular-nums max-md:hidden">
        {index + 1} / {present.length}
      </span>
      <IconButton
        icon={IconChevronUp}
        label="Previous issue"
        shortcut="issue.previous"
        size="small"
        // 44 px on phones, so the hit area stays inside the screen.
        className="max-md:size-44"
        aria-disabled={previous ? undefined : true}
        onClick={() => press('Previous issue', previous)}
      />
      <IconButton
        icon={IconChevronDown}
        label="Next issue"
        shortcut="issue.next"
        size="small"
        className="max-md:size-44"
        aria-disabled={next ? undefined : true}
        onClick={() => press('Next issue', next)}
      />
    </nav>
  );
}

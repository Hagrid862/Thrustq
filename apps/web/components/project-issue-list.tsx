'use client';

import type { IssueStatus } from '@thrustq/shared';
import { useCallback, useMemo, useState, useSyncExternalStore } from 'react';
import { useWindowedRange } from '../lib/list/use-windowed-range';
import { buildItems, COLLAPSED_AT_START, layoutItems, listHeight } from '../lib/list/windowing';
import { useIssueGroups, useRow } from '../lib/store';
import { useCreateIssue } from './create-issue-provider';
import { IssueGroupHeader } from './issue-group-header';
import { IssueRow } from './issue-row';

type Props = {
  /** The project whose issues the list shows. */
  projectId: string;
  /** The workspace slug of the address, for the rows' links. */
  workspace: string;
  /** A filter is on (#122): groups with no match are hidden. Without one every status shows, empty or not. */
  filtered?: boolean;
};

/** The header is `h-32`, a row `h-row` (`size/row`, 36) and `max-md:h-44` on phones (layout.md): the CSS and these must agree. */
const HEADER_HEIGHT = 32;
const ROW_HEIGHT = 36;
const PHONE_ROW_HEIGHT = 44;

const PHONE_QUERY = '(max-width: 767px)';

function subscribePhone(onChange: () => void) {
  if (typeof window.matchMedia !== 'function') return () => {};
  const query = window.matchMedia(PHONE_QUERY);
  query.addEventListener('change', onChange);
  return () => query.removeEventListener('change', onChange);
}

function isPhone() {
  return typeof window.matchMedia === 'function' && window.matchMedia(PHONE_QUERY).matches;
}

/**
 * The project's issues (F9, #190): one group per status, active work first, Done and Canceled collapsed until the
 * person opens them. Which groups are open is this component's state only: it starts the same on every visit
 * (remembering it is post-MVP, #41).
 *
 * Only the rows near the viewport are in the DOM (the MVP budget is 1,000 issues in one project): the list is a flat
 * sequence of headers and rows of two fixed heights, and `useWindowedRange` picks the slice that shows. Each row reads
 * its own issue, so this component re-renders when a group's membership changes, not when an issue's fields do.
 */
export function ProjectIssueList({ projectId, workspace, filtered = false }: Props) {
  const project = useRow('project', projectId);
  const groups = useIssueGroups({ projectId });
  const createIssue = useCreateIssue();
  const phone = useSyncExternalStore(subscribePhone, isPhone, () => false);
  const [collapsed, setCollapsed] = useState<ReadonlySet<IssueStatus>>(() => new Set(COLLAPSED_AT_START));

  const items = useMemo(() => buildItems(groups, collapsed, { hideEmpty: filtered }), [groups, collapsed, filtered]);
  const layout = useMemo(
    () => layoutItems(items, { header: HEADER_HEIGHT, row: phone ? PHONE_ROW_HEIGHT : ROW_HEIGHT }),
    [items, phone],
  );
  const { ref, range } = useWindowedRange<HTMLDivElement>(layout);

  const toggle = useCallback((status: IssueStatus) => {
    setCollapsed((current) => {
      const next = new Set(current);
      if (!next.delete(status)) next.add(status);
      return next;
    });
  }, []);

  if (!project) return null;

  const start = Math.min(range.start, items.length);
  const end = Math.min(range.end, items.length);

  return (
    <div ref={ref}>
      <div aria-hidden style={{ height: layout.offsets[start] ?? 0 }} />
      {items
        .slice(start, end)
        .map((item) =>
          item.kind === 'header' ? (
            <IssueGroupHeader
              key={item.key}
              status={item.status}
              count={item.count}
              expanded={item.expanded}
              onToggle={() => toggle(item.status)}
              onCreate={() => createIssue.open({ projectId, status: item.status })}
            />
          ) : (
            <IssueRow key={item.key} issueId={item.issueId} prefix={project.prefix} workspace={workspace} />
          ),
        )}
      <div aria-hidden style={{ height: listHeight(layout) - (layout.offsets[end] ?? 0) }} />
    </div>
  );
}

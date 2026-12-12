'use client';

import { IconPlus } from '@tabler/icons-react';
import type { IssueStatus } from '@thrustq/shared';
import { useCallback, useId, useMemo, useState } from 'react';
import { heightChanged, layoutColumn } from '../lib/board/windowing';
import { useWindowedRange } from '../lib/list/use-windowed-range';
import { listHeight } from '../lib/list/windowing';
import { BoardCard } from './board-card';
import { IconButton } from './icon-button';
import { groupLabel } from './issue-group-header';
import { MeasuredItem } from './measured-item';
import { StatusIcon, statusNames } from './status-icon';

type Props = {
  status: IssueStatus;
  /** The column's issues in display order: priority, then newest. */
  issueIds: readonly string[];
  prefix: string;
  workspace: string;
  /** Opens the create issue form with this status. */
  onCreate: () => void;
};

/**
 * `board/column` (components.md, #111): a 300 px plain lane, a 32 px header (status icon, name, count, "+") and the
 * cards, scrolling on their own. A group labelled by its heading, a list of cards inside (accessibility.md). Only
 * the cards near the viewport are in the DOM: a column of hundreds stays cheap (the MVP budget is 1,000 issues in
 * one project, and one column may hold most of them).
 */
export function BoardColumn({ status, issueIds, prefix, workspace, onCreate }: Props) {
  const headingId = useId();
  const [measured, setMeasured] = useState<ReadonlyMap<string, number>>(() => new Map());
  const layout = useMemo(() => layoutColumn(issueIds, measured), [issueIds, measured]);
  const { ref, range } = useWindowedRange<HTMLUListElement>(layout);

  const onHeight = useCallback((issueId: string, height: number) => {
    setMeasured((current) => {
      if (!heightChanged(current.get(issueId), height)) return current;
      return new Map(current).set(issueId, height);
    });
  }, []);

  const start = Math.min(range.start, issueIds.length);
  const end = Math.min(range.end, issueIds.length);

  return (
    // A group labelled by its heading (accessibility.md, "Board"): a `fieldset` would be a form control.
    // biome-ignore lint/a11y/useSemanticElements: see above
    <div
      role="group"
      aria-labelledby={headingId}
      className="flex h-full w-300 shrink-0 flex-col gap-8 rounded-8 p-8"
      data-status={status}
    >
      <header className="flex h-32 shrink-0 items-center gap-8 px-4">
        <StatusIcon status={status} aria-hidden />
        <h2 id={headingId} aria-label={groupLabel(status, issueIds.length)} className="m-0 flex items-center gap-8">
          <span className="text-body-medium text-text-primary">{statusNames[status]}</span>
          <span className="text-small text-text-tertiary tabular-nums">{issueIds.length}</span>
        </h2>
        <span className="flex-1" />
        <IconButton icon={IconPlus} size="small" label={`Create ${statusNames[status]} issue`} onClick={onCreate} />
      </header>
      {/* The 4 px around the cards keep their focus ring from being clipped by the scroll area. */}
      <div className="-m-4 min-h-0 flex-1 overflow-y-auto p-4">
        {issueIds.length === 0 ? (
          <p className="m-0 px-4 py-8 text-small text-text-tertiary">No issues</p>
        ) : (
          <ul ref={ref} aria-labelledby={headingId} className="m-0 list-none p-0">
            <li aria-hidden style={{ height: layout.offsets[start] ?? 0 }} />
            {issueIds.slice(start, end).map((issueId, offset) => (
              <MeasuredItem
                key={issueId}
                issueId={issueId}
                onHeight={onHeight}
                // The gap between cards (`space/8`) is the slot's own padding, so a slot's height is its stride.
                className="pb-8"
                aria-posinset={start + offset + 1}
                aria-setsize={issueIds.length}
              >
                <BoardCard issueId={issueId} prefix={prefix} workspace={workspace} />
              </MeasuredItem>
            ))}
            <li aria-hidden style={{ height: listHeight(layout) - (layout.offsets[end] ?? 0) }} />
          </ul>
        )}
      </div>
    </div>
  );
}

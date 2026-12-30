'use client';

import type { SyncRow } from '@thrustq/shared';
import { useEffect, useState } from 'react';
import { useIssueStatus } from '../lib/status/use-statuses';
import { personLabel, useIssueLabels, useUser } from '../lib/store';
import { Avatar } from './avatar';
import { IssueStatusIcon } from './issue-status-icon';
import { LabelChip } from './label-chip';
import type { MentionMarkdown } from './mention-markdown';
import { PriorityIcon, priorityNames } from './priority-icon';

/** A property as a pill, the size and edge of a label's. */
const chipClass = 'flex h-6 items-center gap-1.5 rounded-control border border-border-strong px-2.5';

let renderer: typeof MentionMarkdown | undefined;

/**
 * The description, with the Markdown renderer loaded on demand: it is not in a list's first load (#609,
 * performance.md "Bundle budget"). When its code can't be fetched (offline, never loaded), the panel says so.
 */
function Description({ children }: { children: string }) {
  const [Renderer, setRenderer] = useState(() => renderer);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (Renderer) return;
    let mounted = true;
    import('./mention-markdown').then(
      (module) => {
        renderer = module.MentionMarkdown;
        if (mounted) setRenderer(() => renderer);
      },
      () => {
        if (mounted) setFailed(true);
      },
    );
    return () => {
      mounted = false;
    };
  }, [Renderer]);

  if (!Renderer) {
    return failed ? (
      <p className="text-body text-text-tertiary">The description couldn’t be loaded. Open the issue to read it.</p>
    ) : null;
  }
  return (
    <Renderer headingLevel={3} className="text-reading text-text-primary">
      {children}
    </Renderer>
  );
}

/** An issue to be read, not changed: title, properties and description. In the peek and beside the triage queue. */
export function IssueSummary({ issue }: { issue: SyncRow<'issue'> }) {
  const assignee = useUser(issue.assignee_id);
  const status = useIssueStatus(issue);
  const labels = useIssueLabels(issue.id);
  return (
    <>
      <h2 className="text-section text-text-primary">{issue.title}</h2>
      <ul aria-label="Properties" className="mt-3 flex flex-wrap items-center gap-1 text-small text-text-secondary">
        <li className={chipClass}>
          <IssueStatusIcon issue={issue} aria-hidden />
          {status.name}
        </li>
        <li className={chipClass}>
          <PriorityIcon priority={issue.priority} aria-hidden />
          {priorityNames[issue.priority]}
        </li>
        <li className={chipClass}>
          {assignee ? (
            <>
              <Avatar name={personLabel(assignee)} userId={assignee.id} size={18} aria-hidden />
              {personLabel(assignee)}
            </>
          ) : (
            'Unassigned'
          )}
        </li>
        {labels.map((label) => (
          <li key={label.id} className="flex">
            <LabelChip color={label.color}>{label.name}</LabelChip>
          </li>
        ))}
      </ul>
      <div className="mt-4">
        {issue.description ? (
          <Description>{issue.description}</Description>
        ) : (
          <p className="text-body text-text-tertiary">No description</p>
        )}
      </div>
    </>
  );
}

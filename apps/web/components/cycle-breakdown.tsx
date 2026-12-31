'use client';

import { ProgressBar } from '@lurtia/lurt';
import type { IssuePriority } from '@thrustq/shared';
import { type ReactNode, useId, useRef, useState } from 'react';
import { useListMotion } from '../lib/list/use-list-motion';
import { type CycleShare, type CycleShares, useRow } from '../lib/store';
import { Avatar } from './avatar';
import { LabelDot } from './label-chip';
import { PriorityIcon, priorityNames } from './priority-icon';
import { ProjectGlyph } from './project-icon';
import { SegmentedControl, type SegmentedOption } from './segmented-control';

type Facet = 'assignees' | 'labels' | 'priorities' | 'projects';

const FACETS: readonly SegmentedOption<Facet>[] = [
  { value: 'assignees', label: 'People' },
  { value: 'labels', label: 'Labels' },
  { value: 'priorities', label: 'Priority' },
  { value: 'projects', label: 'Projects' },
];

function LabelMark({ id }: { id: string }) {
  const label = useRow('label', id);
  return label ? <LabelDot color={label.color} /> : null;
}

function ProjectMark({ id }: { id: string }) {
  const project = useRow('project', id);
  return project ? <ProjectGlyph project={project} /> : null;
}

/** What stands before a row's name; "none" keeps the place empty, so the names stay in line. */
function leading(facet: Facet, row: CycleShare): ReactNode {
  if (row.key === null) return null;
  if (facet === 'assignees') return <Avatar name={row.name} userId={row.key} size={16} aria-hidden />;
  if (facet === 'labels') return <LabelMark id={row.key} />;
  if (facet === 'projects') return <ProjectMark id={row.key} />;
  return <PriorityIcon priority={row.key as IssuePriority} aria-hidden />;
}

function Share({ facet, row }: { facet: Facet; row: CycleShare }) {
  const { name, scope, started, completed } = row;
  const sentence = `${name}: ${completed} of ${scope} done${started > 0 ? `, ${started} in progress` : ''}`;
  return (
    <li data-motion-key={`${facet}:${row.key}`} className="flex h-8 items-center gap-2 px-1 text-body">
      <span aria-hidden className="flex w-4 shrink-0 justify-center">
        {leading(facet, row)}
      </span>
      <span className="sr-only">{sentence}</span>
      <span aria-hidden className="min-w-0 grow truncate text-text-primary">
        {name}
      </span>
      {started > 0 && (
        <span aria-hidden className="shrink-0 text-small text-text-tertiary tabular-nums max-md:hidden">
          {started} in progress
        </span>
      )}
      <span aria-hidden className="w-24 shrink-0 max-md:w-16">
        <ProgressBar
          aria-label={`${name}: issues done`}
          value={Math.round((completed / scope) * 100)}
          className="bg-surface-pressed"
        />
      </span>
      <span aria-hidden className="w-12 shrink-0 text-right text-small text-text-tertiary tabular-nums">
        {completed}/{scope}
      </span>
    </li>
  );
}

/** The cycle's scope split by who has it, its labels, priority and project (docs/product/cycles.md, "Cycle details"). */
export function CycleBreakdown({ shares }: { shares: CycleShares }) {
  const [facet, setFacet] = useState<Facet>('assignees');
  const headingId = useId();
  const rows: readonly CycleShare[] =
    facet === 'priorities'
      ? shares.priorities.map((slice) => ({ ...slice, name: priorityNames[slice.key as IssuePriority] }))
      : shares[facet];
  const list = useRef<HTMLUListElement>(null);
  useListMotion(
    list,
    rows.map((row) => `${facet}:${row.key}`),
  );
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <h3 id={headingId} className="text-body-medium text-text-primary">
          Breakdown
        </h3>
        {/* The padding leaves the focus ring inside what may scroll on the narrowest phones. */}
        <div className="-m-1 max-w-full overflow-x-auto p-1">
          <SegmentedControl label="Break down by" options={FACETS} value={facet} onValueChange={setFacet} />
        </div>
      </div>
      <ul ref={list} className="relative m-0 flex list-none flex-col p-0">
        {rows.map((row) => (
          <Share key={`${facet}:${row.key}`} facet={facet} row={row} />
        ))}
      </ul>
    </section>
  );
}

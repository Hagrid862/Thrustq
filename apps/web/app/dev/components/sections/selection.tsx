'use client';

import { useState } from 'react';
import { listRow } from '../../../../components/list-heading';
import { SegmentedControl } from '../../../../components/segmented-control';
import { StepSwap } from '../../../../components/step-swap';
import { cx } from '../../../../lib/cx';
import { type ShortcutId, shortcutDefinition } from '../../../../lib/shortcuts/definitions';
import { useShortcut } from '../../../../lib/shortcuts/hooks';
import { useSelection } from '../../../../lib/use-selection';
import { Row, Specimen } from '../specimen';

const views = [
  { value: 'list', label: 'List' },
  { value: 'board', label: 'Board' },
] as const;

const columns = [
  { name: 'Todo', ids: ['WEB-1', 'WEB-2', 'WEB-3'] },
  { name: 'In progress', ids: ['WEB-4'] },
  { name: 'In review', ids: [] },
  { name: 'Done', ids: ['WEB-5', 'WEB-6'] },
];

/** The selected item: `surface/selected` and a 1 px inner outline, which replaces the focus ring. */
const selectedClass =
  'data-selected:bg-surface-selected data-selected:outline-1 data-selected:-outline-offset-1 data-selected:outline-accent-focus data-selected:outline-solid';
const rowClass = cx(listRow, 'h-row text-body text-text-primary', selectedClass);
const cardClass = cx(
  'rounded-md bg-surface-raised p-4 text-body text-text-primary shadow-soft-2 motion-state hover:bg-surface-card-hover hover:shadow-soft-4 forced-colors:border',
  selectedClass,
);

/** The `issue` shortcuts act on the selection: the screen binds them. */
function useIssueAction(id: ShortcutId, issue: string | null, report: (text: string) => void) {
  useShortcut(
    id,
    () => {
      report(`${shortcutDefinition(id).label}: ${issue}`);
    },
    { enabled: issue !== null },
  );
}

function Demo({ view }: { view: (typeof views)[number]['value'] }) {
  const [last, setLast] = useState('Press J or K, then Enter, S, P, A, I or L.');
  const { selectedId, itemProps } = useSelection({
    kind: view,
    columns: view === 'list' ? [columns.flatMap((column) => column.ids)] : columns.map((column) => column.ids),
    onOpen: (id) => setLast(`Open issue: ${id}`),
    memoryKey: `dev:${view}`,
  });
  useIssueAction('issue.set-status', selectedId, setLast);
  useIssueAction('issue.set-priority', selectedId, setLast);
  useIssueAction('issue.assign', selectedId, setLast);
  useIssueAction('issue.assign-to-me', selectedId, setLast);
  useIssueAction('issue.add-labels', selectedId, setLast);

  return (
    <div className="flex flex-col gap-3">
      {view === 'list' ? (
        <div role="listbox" aria-label="Example issues" className="flex w-full max-w-90 flex-col">
          {columns
            .flatMap((column) => column.ids)
            .map((id) => (
              // biome-ignore lint/a11y/useFocusableInteractive: `itemProps` carries the roving `tabIndex`.
              <div key={id} role="option" aria-selected={id === selectedId} {...itemProps(id)} className={rowClass}>
                {id}
              </div>
            ))}
        </div>
      ) : (
        <div className="flex flex-wrap items-start gap-2">
          {columns.map((column) => (
            <section
              key={column.name}
              aria-label={column.name}
              className="flex w-40 flex-col gap-2 rounded-lg bg-surface-column p-2"
            >
              <h3 className="m-0 px-2 text-body-medium font-semibold text-text-primary">{column.name}</h3>
              <ul className="flex flex-col gap-2">
                {column.ids.map((id) => (
                  <li key={id} aria-current={id === selectedId || undefined} {...itemProps(id)} className={cardClass}>
                    {id}
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
      <p role="status" className="text-small text-text-secondary">
        {last}
      </p>
    </div>
  );
}

export default function SelectionSection() {
  const [view, setView] = useState<(typeof views)[number]['value']>('list');

  return (
    <Specimen title="Keyboard selection">
      <Row label="view">
        <SegmentedControl label="Selection example" options={views} value={view} onValueChange={setView} />
      </Row>
      <StepSwap step={view}>
        <Demo key={view} view={view} />
      </StepSwap>
    </Specimen>
  );
}

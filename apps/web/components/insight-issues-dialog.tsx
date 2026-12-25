'use client';

import { Dialog } from '@base-ui/react/dialog';
import { hasIssueNumber } from '@thrustq/shared';
import Link from 'next/link';
import { csvFilename, downloadCsv, issuesCsv } from '../lib/csv/export-issues';
import { cx } from '../lib/cx';
import { formatValue, type Unit } from '../lib/insights/select';
import { issueKey } from '../lib/issue/issue-key';
import { safeReportError } from '../lib/report-error';
import { routes } from '../lib/routes';
import { Query, useQuery, useStore } from '../lib/store';
import { useSyncIdentity } from '../lib/sync/provider';
import { toast } from '../lib/toast';
import { Button } from './button';
import { levelThree, modalMotion, scrimClass } from './overlay';
import { StatusIcon } from './status-icon';

/** More rows than this are not worth scrolling through; the file has all of them. */
export const ISSUES_SHOWN = 200;

export type IssuesDialogProps = {
  workspace: string;
  /** What the issues are behind: "Ben · In Progress". */
  heading: string;
  unit: Unit;
  /** The issues and what each brings to the chart, in the order shown. */
  issues: readonly { id: string; value: number }[];
  onClose: () => void;
};

/** The issues behind a bar, a column or a figure of a chart (#777), read from the local copy like the chart itself. */
export function InsightIssuesDialog({ workspace, heading, unit, issues, onClose }: IssuesDialogProps) {
  const store = useStore();
  const userId = useSyncIdentity()?.userId ?? '';
  const count = issues.length === 1 ? '1 issue' : `${issues.length} issues`;

  const exportCsv = () => {
    try {
      downloadCsv(
        csvFilename(heading),
        issuesCsv(
          new Query(store),
          issues.map((issue) => issue.id),
          userId,
        ),
      );
    } catch (error) {
      safeReportError(error);
      toast('Couldn’t export.');
    }
  };

  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal>
        <Dialog.Backdrop className={scrimClass} />
        <Dialog.Popup
          aria-modal="true"
          className={cx(
            levelThree,
            modalMotion,
            'fixed top-1/2 left-1/2 z-50 flex w-640 max-w-[calc(100vw-var(--space-16))] -translate-1/2 flex-col gap-12',
            'max-h-[calc(100dvh-var(--space-16))] rounded-12 p-24 wrap-anywhere',
          )}
        >
          <div className="flex flex-col gap-4">
            <Dialog.Title className="text-section text-text-primary">{heading}</Dialog.Title>
            <Dialog.Description className="text-body text-text-secondary">{count}</Dialog.Description>
          </div>
          <Rows workspace={workspace} unit={unit} issues={issues} onOpen={onClose} />
          {issues.length > ISSUES_SHOWN && (
            <p className="m-0 text-small text-text-tertiary">
              The first {ISSUES_SHOWN} of {issues.length}. The CSV file has all of them.
            </p>
          )}
          <div className="flex flex-wrap justify-end gap-8">
            {issues.length > 0 && (
              <Button variant="secondary" onClick={exportCsv}>
                Export CSV
              </Button>
            )}
            <Button onClick={onClose}>Close</Button>
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function Rows({
  workspace,
  unit,
  issues,
  onOpen,
}: Pick<IssuesDialogProps, 'workspace' | 'unit' | 'issues'> & { onOpen: () => void }) {
  const shown = issues.slice(0, ISSUES_SHOWN);
  const rows = useQuery(
    `insight-issues:${unit}:${shown.map((each) => `${each.id}=${each.value}`).join(',')}`,
    (query) =>
      shown.flatMap(({ id, value }) => {
        const issue = query.row('issue', id);
        const project = issue && query.row('project', issue.project_id);
        return issue && project
          ? [
              {
                id,
                value,
                key: issueKey(project.prefix, issue),
                // An issue made offline has no number yet: its address is its id, as in the lists.
                address: hasIssueNumber(issue) ? issueKey(project.prefix, issue) : issue.id,
                title: issue.title,
                status: issue.status,
              },
            ]
          : [];
      }),
  );
  return (
    <ul aria-label="Issues" className="-mx-4 my-0 flex min-h-0 list-none flex-col overflow-y-auto p-0 text-small">
      {rows.map((row) => (
        <li key={row.id} className="border-border-default border-t first:border-t-0">
          <Link
            href={routes.issue(workspace, row.address)}
            onClick={onOpen}
            className="flex min-h-32 items-center gap-8 rounded-4 px-4 py-4 hover:bg-surface-hover max-md:min-h-44"
          >
            <StatusIcon status={row.status} />
            <span className="shrink-0 text-text-tertiary tabular-nums">{row.key}</span>
            <span className="min-w-0 flex-1 truncate text-text-primary">{row.title}</span>
            {unit !== 'issues' && (
              <span className="shrink-0 text-text-secondary tabular-nums">{formatValue(row.value, unit)}</span>
            )}
          </Link>
        </li>
      ))}
    </ul>
  );
}

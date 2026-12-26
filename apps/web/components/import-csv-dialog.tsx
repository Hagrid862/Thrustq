'use client';

import { Dialog } from '@base-ui/react/dialog';
import { type IssueStatus, issueStatusSchema, type SyncRow } from '@thrustq/shared';
import { type ChangeEvent, type RefObject, useEffect, useMemo, useRef, useState } from 'react';
import {
  type CsvFile,
  guessMapping,
  IMPORT_FIELDS,
  IMPORT_MAX_BYTES,
  IMPORT_MAX_ROWS,
  type ImportField,
  type ImportPlan,
  importRequests,
  type Mapping,
  planImport,
  readCsv,
  statusOf,
  statusValues,
} from '../lib/csv/import-issues';
import { cx } from '../lib/cx';
import { uuid7 } from '../lib/local-db/uuid7';
import { safeReportError } from '../lib/report-error';
import { selectTeamStatuses } from '../lib/status/team-statuses';
import { Query, selectLabels, selectProjectViewers, selectWorkspaceRole, useStore } from '../lib/store';
import { useConnectionGuard, useSyncEngine, useSyncIdentity } from '../lib/sync/provider';
import { claimRollbackNotices } from '../lib/sync/rollbacks';
import { toast } from '../lib/toast';
import { useShowProblem } from '../lib/use-show-problem';
import { Button } from './button';
import { Checkbox } from './checkbox';
import { Field, useFieldControl } from './field';
import { levelThree, modalMotion, scrimClass } from './overlay';
import { Select } from './select';
import { statusNames } from './status-icon';
import { textControlEdge } from './text-input';

export type ImportCsvDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  project: Pick<SyncRow<'project'>, 'id' | 'name'>;
  /** Where focus goes on close: the project menu's button. */
  returnFocus?: RefObject<HTMLElement | null>;
};

const count = (number: number, one: string, other = `${one}s`) => `${number} ${number === 1 ? one : other}`;

const commentTotal = ({ issues }: ImportPlan) => issues.reduce((sum, issue) => sum + issue.comments.length, 0);

/** What the file holds that the issues will not, a line each. */
function leftLines({ left }: ImportPlan): string[] {
  return (
    [
      [left.archived, 'archived row', 'is skipped', 'are skipped'],
      [left.untitled, 'row without a title', 'is skipped', 'are skipped'],
      [left.assignees, 'assignee', 'is not in this project: unassigned', 'are not in this project: unassigned'],
      [left.dates, 'due date', 'can’t be read: left empty', 'can’t be read: left empty'],
      [left.estimates, 'estimate', 'is not on the team’s scale', 'are not on the team’s scale'],
      [left.parents, 'parent', 'can’t be kept: a top-level issue', 'can’t be kept: top-level issues'],
      [left.labels, 'label', 'is left off', 'are left off'],
      [left.shortened, 'title or description', 'is cut to the limit', 'are cut to the limit'],
      [left.teamStatuses, 'team status', 'is not one of this team’s', 'are not of this team’s statuses'],
      [left.created, 'created date', 'can’t be read: today is used', 'can’t be read: today is used'],
      [left.comments, 'comment', 'is over the limit and left out', 'are over the limit and left out'],
      [left.relations, 'relation', 'names an issue that isn’t in the file', 'name issues that aren’t in the file'],
      [left.relationsOver, 'relation', 'is over the limit and left out', 'are over the limit and left out'],
    ] as const
  ).flatMap(([number, noun, one, other]) => {
    if (number === 0) return [];
    const plurals: Record<string, string> = {
      'row without a title': 'rows without a title',
      'team status': 'team statuses',
    };
    const many = plurals[noun] ?? `${noun}s`;
    return [`${count(number, noun, many)} ${number === 1 ? one : other}.`];
  });
}

/**
 * "Import CSV" (#712, docs/guides/csv.md): choose a file, check which column is what, and make its issues in the
 * project. The issues are ordinary `issue.create` mutations, so the server checks each like one made by hand, and an
 * import that makes no new label works offline.
 */
export function ImportCsvDialog({ open, onOpenChange, project, returnFocus }: ImportCsvDialogProps) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange} disablePointerDismissal>
      <Dialog.Portal>
        <Dialog.Backdrop className={scrimClass} />
        <Dialog.Popup
          aria-modal="true"
          finalFocus={returnFocus}
          className={cx(
            levelThree,
            modalMotion,
            'fixed top-1/2 left-1/2 z-50 flex max-h-[calc(100dvh-var(--space-16))] w-400 max-w-[calc(100vw-var(--space-16))] -translate-1/2 flex-col overflow-y-auto rounded-12 p-16',
          )}
        >
          <Dialog.Title className="text-section text-text-primary">Import CSV</Dialog.Title>
          {/* Mounted only while open, so the next opening starts with no file. */}
          <ImportForm project={project} onClose={() => onOpenChange(false)} />
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function ImportForm({ project, onClose }: { project: ImportCsvDialogProps['project']; onClose: () => void }) {
  const store = useStore();
  const engine = useSyncEngine();
  const { canEdit, online } = useConnectionGuard();
  // Closed while the new labels are on their way: the issues are not made.
  const closed = useRef(false);
  useEffect(() => {
    closed.current = false;
    return () => {
      closed.current = true;
    };
  }, []);
  const [file, setFile] = useState<CsvFile | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [mapping, setMapping] = useState<Mapping | null>(null);
  const [choices, setChoices] = useState<Record<string, IssueStatus>>({});
  const [includeDuplicates, setIncludeDuplicates] = useState(false);
  const [busy, setBusy] = useState(false);
  const fields = useRef<HTMLDivElement>(null);
  const showProblem = useShowProblem(fields);

  const userId = useSyncIdentity()?.userId;
  const contextNow = () => {
    const query = new Query(store);
    const team = query.row('team', query.row('project', project.id)?.team_id ?? '');
    return {
      people: selectProjectViewers(query, project.id),
      labels: selectLabels(query),
      scale: team?.estimate_scale ?? ('none' as const),
      statuses: selectTeamStatuses(query, team?.id),
      existing: query.rows('issue').filter((issue) => issue.project_id === project.id),
      makesLabels: !userId || selectWorkspaceRole(query, userId) !== 'guest',
    };
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: the summary is of the copy as it was; the import reads it again.
  const plan = useMemo(
    () => (file && mapping ? planImport(file, mapping, choices, contextNow(), { includeDuplicates }) : null),
    [file, mapping, choices, includeDuplicates, project.id, store],
  );
  const values = useMemo(() => (file && mapping ? statusValues(file, mapping) : []), [file, mapping]);

  const choose = async (event: ChangeEvent<HTMLInputElement>) => {
    const chosen = event.target.files?.[0];
    setFile(null);
    setMapping(null);
    setChoices({});
    setIncludeDuplicates(false);
    setProblem(null);
    if (!chosen) return;
    if (chosen.size > IMPORT_MAX_BYTES) {
      setProblem('The file is over 5 MB. Split it and import the parts.');
      return;
    }
    let read: ReturnType<typeof readCsv>;
    try {
      // Not `text()`: it turns the letters of a file in another encoding into "\uFFFD" without a word.
      read = readCsv(new TextDecoder('utf-8', { fatal: true }).decode(await chosen.arrayBuffer()));
    } catch (error) {
      // A `TypeError` is the decoder's: the file is not UTF-8.
      if (!(error instanceof TypeError)) safeReportError(error);
      read = { error: 'The file couldn’t be read. Save it as “CSV UTF-8” and choose it again.' };
    }
    if ('error' in read) {
      setProblem(read.error);
      return;
    }
    setFile(read);
    setMapping(guessMapping(read.headers));
  };

  // `label.create` is online-only, and a refused one would take every issue that asks for the label with it.
  const needsConnection = !online && plan !== null && plan.newLabels.length > 0;

  const run = async () => {
    if (!engine || !canEdit || busy || needsConnection || !file || !mapping) return;
    // The project may have been archived or lost since the dialog opened.
    const now = new Query(store).row('project', project.id);
    if (!now || now.archived_at) {
      setProblem('This project takes no new issues now.');
      showProblem();
      return;
    }
    setBusy(true);
    setProblem(null);
    const context = contextNow();
    const planned = planImport(file, mapping, choices, context, { includeDuplicates });
    const requests = importRequests(planned, project.id, context.labels, () => uuid7());
    const labelCount = planned.newLabels.length;
    // Claimed before the first push answer: one notice for the import, not one for each refused change.
    const send = async (part: typeof requests) => {
      const handles = await engine.mutateMany(part);
      const release = claimRollbackNotices(handles.map(({ mutationId }) => mutationId));
      const refused = Promise.all(handles.map((handle) => handle.settled)).then((outcomes) => {
        release();
        return outcomes.filter(({ status }) => status === 'rejected' || status === 'dropped').length;
      });
      return { refused };
    };
    try {
      // The new labels first: the issues are sent only once the server has them.
      if (labelCount > 0) {
        const refused = await (await send(requests.slice(0, labelCount))).refused;
        if (closed.current) {
          toast('Import canceled. No issues were made.');
          return;
        }
        if (refused > 0) {
          setBusy(false);
          setProblem('A new label couldn’t be made, so no issues were. Press Import to try again.');
          showProblem();
          return;
        }
      }
      const { refused } = await send(requests.slice(labelCount));
      toast(`Imported ${count(planned.issues.length, 'issue')}`);
      onClose();
      void refused.then((number) => {
        if (number > 0) {
          toast(`${count(number, 'change')} of the import couldn’t be saved.`, { kind: 'rollback' });
        }
      });
    } catch (error) {
      safeReportError(error);
      setBusy(false);
      setProblem('Couldn’t save the issues. Try again.');
      showProblem();
    }
  };

  const setColumn = (field: ImportField, value: string) => {
    setMapping((now) => now && { ...now, [field]: value === '' ? null : Number(value) });
    if (field === 'status') setChoices({});
  };
  const ready = plan !== null && plan.issues.length > 0;

  return (
    <form
      className="flex min-h-0 flex-col"
      onSubmit={(event) => {
        event.preventDefault();
        void run();
      }}
    >
      {/* Only this part scrolls, so Cancel and the submit stay in sight. The side padding keeps the focus rings whole. */}
      <div
        ref={fields}
        className="relative -mx-16 mt-8 flex min-h-0 scroll-py-4 flex-col gap-16 overflow-y-auto px-16 pb-4"
      >
        <Dialog.Description className="m-0 text-reading text-text-secondary">
          Makes issues in {project.name} from a CSV file, such as an export of Thrustq, Asana or Trello, with at most{' '}
          {IMPORT_MAX_ROWS} rows. Assignees and mentioned people are notified. Rows that are issues of the project
          already are skipped.
        </Dialog.Description>
        <Field label="CSV file" error={problem}>
          <FileInput onChange={(event) => void choose(event)} />
        </Field>
        {file && mapping && (
          <>
            <fieldset className="flex flex-col gap-8">
              <legend className="mb-8 text-small-medium text-text-secondary">Columns</legend>
              {IMPORT_FIELDS.map(({ field, label }) => (
                <Field key={field} label={label}>
                  <Select value={mapping[field] ?? ''} onChange={(event) => setColumn(field, event.target.value)}>
                    <option value="">Not in the file</option>
                    {file.headers.map((header, index) => (
                      // Two columns can have one name, and the place is the column.
                      // biome-ignore lint/suspicious/noArrayIndexKey: the headers never reorder.
                      <option key={index} value={index}>
                        {header || `Column ${index + 1}`}
                      </option>
                    ))}
                  </Select>
                </Field>
              ))}
            </fieldset>
            {values.length > 0 && (
              <fieldset className="flex flex-col gap-8">
                <legend className="mb-8 text-small-medium text-text-secondary">Statuses</legend>
                {values.map((value) => (
                  <Field key={value} label={value}>
                    <Select
                      value={statusOf(value, choices)}
                      onChange={(event) => {
                        const status = issueStatusSchema.parse(event.target.value);
                        setChoices((now) => ({ ...now, [value]: status }));
                      }}
                    >
                      {issueStatusSchema.options.map((status) => (
                        <option key={status} value={status}>
                          {statusNames[status]}
                        </option>
                      ))}
                    </Select>
                  </Field>
                ))}
              </fieldset>
            )}
          </>
        )}
        {plan && (
          <div role="status" className="flex flex-col gap-4 text-small text-text-secondary">
            <p>
              {count(plan.issues.length, 'issue')}
              {plan.newLabels.length > 0 && ` and ${count(plan.newLabels.length, 'new label')}`} will be made.
            </p>
            {(commentTotal(plan) > 0 || plan.relations.length > 0) && (
              <p>
                With {count(commentTotal(plan), 'comment')} and {count(plan.relations.length, 'relation')}.
              </p>
            )}
            {plan.duplicates > 0 && (
              <>
                <p>
                  {plan.duplicates === 1 ? '1 row is' : `${plan.duplicates} rows are`} in this project already
                  {includeDuplicates ? '.' : ' and skipped.'}
                </p>
                <Checkbox
                  label="Import them again"
                  checked={includeDuplicates}
                  onChange={(event) => setIncludeDuplicates(event.target.checked)}
                />
              </>
            )}
            {needsConnection && <p>New labels need a connection. Go online, or leave the Labels column out.</p>}
            {leftLines(plan).map((line) => (
              <p key={line}>{line}</p>
            ))}
          </div>
        )}
      </div>
      <div className="mt-12 flex shrink-0 justify-end gap-8">
        <Button variant="secondary" onClick={onClose}>
          Cancel
        </Button>
        <Button
          type="submit"
          variant="primary"
          aria-disabled={ready && canEdit && !busy && !needsConnection ? undefined : true}
          aria-busy={busy || undefined}
        >
          {ready ? `Import ${count(plan.issues.length, 'issue')}` : 'Import'}
        </Button>
      </div>
    </form>
  );
}

/** A file input inside a `Field`, so its label names it and an error is tied to it. */
function FileInput({ onChange }: { onChange: (event: ChangeEvent<HTMLInputElement>) => void }) {
  const control = useFieldControl({});
  return (
    <input
      {...control}
      type="file"
      accept=".csv,text/csv"
      // The box of a field, so the focus ring is rounded; the padding centres the 24 px button in it.
      className={cx(
        textControlEdge,
        'h-input w-full min-w-0 p-3 text-small text-text-secondary file:mr-8 file:h-button-sm file:cursor-pointer file:rounded-8 file:border-0 file:bg-transparent file:px-8 file:text-body-medium file:text-text-primary file:shadow-control hover:file:bg-surface-hover max-md:h-44 max-md:py-9',
      )}
      onChange={onChange}
    />
  );
}

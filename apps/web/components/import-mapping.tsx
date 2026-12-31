'use client';

import type { ImportPreview, StartDataImport } from '@thrustq/shared';
import { useMemo, useState } from 'react';
import { count } from '../lib/import/imports';
import {
  importStatusChoices,
  noPicks,
  type Picks,
  personValue,
  SAME_NAME,
  SKIP,
  startBody,
  statusValue,
  UNASSIGNED,
} from '../lib/import/mapping';
import { applicableLabels } from '../lib/issue/label-groups';
import { useProjectLabel } from '../lib/project/use-project-label';
import { choiceValue, selectTeamStatuses } from '../lib/status/team-statuses';
import { personLabel, useProjectViewers, useQuery, useRow } from '../lib/store';
import { selectLabels } from '../lib/store/query';
import { Fold } from './appear';
import { Button } from './button';
import { DropdownSelect } from './dropdown-select';
import { Field } from './field';
import { SettingRow } from './settings-section';

type Props = {
  preview: ImportPreview;
  /** The source's name, "GitHub" or "Linear". */
  source: string;
  busy: boolean;
  /** Why the API refused the start. */
  error: string | null;
  onStart: (body: StartDataImport) => void;
  onBack: () => void;
  onCancel: () => void;
};

const heading = 'm-0 pt-1 text-body-medium font-semibold text-text-primary';
const control = 'w-60 max-w-full';

/** The preview of an import and where each thing of the source goes: project, statuses, labels and people. */
export function ImportMapping({ preview, source, busy, error, onStart, onBack, onCancel }: Props) {
  const [projectId, setProjectId] = useState<string | null>(null);
  const [picks, setPicks] = useState<Picks>(noPicks);
  const [missing, setMissing] = useState(false);

  const projects = useQuery('import-projects', (query) =>
    [...query.rows('project')].filter((row) => row.archived_at === null).sort((a, b) => a.name.localeCompare(b.name)),
  );
  const projectLabel = useProjectLabel();
  const project = useRow('project', projectId);
  const team = useRow('team', project?.team_id);
  const statusRows = useQuery(`team-statuses:${team?.id}`, (query) => selectTeamStatuses(query, team?.id));
  const choices = useMemo(
    () => importStatusChoices(statusRows, team?.triage_enabled ?? false),
    [statusRows, team?.triage_enabled],
  );
  const labels = useQuery('import-labels', (query) => applicableLabels(selectLabels(query)));
  const people = useProjectViewers(projectId ?? '');
  const viewers = useMemo(() => new Set(people.map((person) => person.id)), [people]);

  const { counts } = preview;
  const fresh = counts.issues - counts.alreadyImported;
  const pick = (part: keyof Picks, key: string, value: string) =>
    setPicks((previous) => ({ ...previous, [part]: { ...previous[part], [key]: value } }));

  const start = () => {
    if (busy) return;
    if (!projectId || !project) {
      setMissing(true);
      return;
    }
    onStart(startBody(preview, projectId, choices, viewers, picks));
  };

  return (
    <div className="flex flex-col gap-3">
      <p className="m-0 text-body text-text-primary">
        {count(counts.issues, 'issue')}, {count(counts.comments, 'comment')}
        {counts.subIssues > 0 && `, ${count(counts.subIssues, 'sub-issue')}`}.
        {counts.alreadyImported > 0 &&
          ` ${counts.alreadyImported} already imported: ${counts.alreadyImported === 1 ? 'it is' : 'they are'} not made again.`}
        {counts.pullRequestsSkipped > 0 && ` ${count(counts.pullRequestsSkipped, 'pull request')} left out.`}
      </p>

      {preview.sample.length > 0 && (
        <ul aria-label="Sample of the issues" className="m-0 flex list-none flex-col p-0">
          {preview.sample.map((issue) => (
            <li key={issue.ref} className="flex min-h-7 items-center gap-2 text-small">
              <span className="shrink-0 font-mono text-text-tertiary">{issue.ref}</span>
              <span className="min-w-0 flex-1 truncate text-text-secondary">{issue.title}</span>
              {issue.imported && <span className="shrink-0 text-text-tertiary">Already imported</span>}
            </li>
          ))}
        </ul>
      )}

      <Field
        label="Destination project"
        error={missing && !project ? 'Pick the project the issues go into.' : undefined}
        className="w-full max-w-100"
      >
        <DropdownSelect
          searchable
          placeholder="Pick a project"
          searchPlaceholder="Search projects…"
          value={projectId}
          options={projects.map((row) => ({ value: row.id, label: projectLabel(row) }))}
          onValueChange={(value) => {
            setProjectId(value);
            // A status belongs to a team: what was picked for another one no longer holds.
            setPicks((previous) => ({ ...previous, statuses: {} }));
          }}
        />
      </Field>

      <Fold outer="-mt-3" className="flex flex-col gap-3 pt-3">
        {project ? (
          <>
            <h3 className={heading}>Statuses</h3>
            {preview.states.map((state) => (
              <SettingRow key={state.key} name={state.name} hint={count(state.count, 'issue')}>
                <DropdownSelect
                  size="sm"
                  className={control}
                  aria-label={`Status for ${state.name}`}
                  value={statusValue(state, choices, picks)}
                  options={choices.map((choice) => ({ value: choiceValue(choice), label: choice.name }))}
                  onValueChange={(value) => pick('statuses', state.key, value)}
                />
              </SettingRow>
            ))}

            {preview.labels.length > 0 && <h3 className={heading}>Labels</h3>}
            {preview.labels.map((label) => {
              const same = labels.find((entry) => entry.label.name.toLowerCase() === label.name.trim().toLowerCase());
              return (
                <SettingRow key={label.key} name={label.name} hint={count(label.count, 'issue')}>
                  <DropdownSelect
                    size="sm"
                    searchable
                    className={control}
                    aria-label={`Label for ${label.name}`}
                    value={picks.labels[label.key] ?? SAME_NAME}
                    options={[
                      { value: SAME_NAME, label: same ? `Use “${same.name}”` : 'Create with this name' },
                      { value: SKIP, label: 'Don’t import' },
                      ...labels
                        .filter((entry) => entry !== same)
                        .map((entry) => ({ value: entry.label.id, label: entry.name })),
                    ]}
                    onValueChange={(value) => pick('labels', label.key, value)}
                  />
                </SettingRow>
              );
            })}

            {preview.people.length > 0 && <h3 className={heading}>People</h3>}
            {preview.people.map((person) => (
              <SettingRow
                key={person.key}
                name={person.name}
                hint={
                  person.suggestedUserId && !viewers.has(person.suggestedUserId)
                    ? `${count(person.count, 'issue')} · their account here can’t see this project`
                    : count(person.count, 'issue')
                }
              >
                <DropdownSelect
                  size="sm"
                  searchable
                  className={control}
                  aria-label={`Person for ${person.name}`}
                  value={personValue(person, viewers, picks)}
                  options={[
                    { value: UNASSIGNED, label: 'Leave unassigned' },
                    ...people.map((user) => ({ value: user.id, label: personLabel(user) })),
                  ]}
                  onValueChange={(value) => pick('people', person.key, value)}
                />
              </SettingRow>
            ))}
          </>
        ) : null}
      </Fold>

      <p className="m-0 max-w-140 text-small text-text-tertiary">
        Imported comments are posted in your name, with the {source} author in the first line. Nobody is notified.
      </p>
      <Fold outer="-mt-3" className="pt-3">
        {error ? (
          <p role="alert" className="m-0 text-small text-danger-text">
            {error}
          </p>
        ) : null}
      </Fold>
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="primary" aria-disabled={busy || undefined} onClick={start}>
          {busy ? 'Starting…' : fresh > 0 ? `Import ${count(fresh, 'issue')}` : 'Import new comments'}
        </Button>
        <Button variant="text" onClick={onBack}>
          Back
        </Button>
        <Button variant="text" onClick={onCancel}>
          Cancel import
        </Button>
      </div>
    </div>
  );
}

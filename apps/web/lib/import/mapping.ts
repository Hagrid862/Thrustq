import type { DataImport, ImportPreview, IssueStatus, StartDataImport, SyncRow } from '@thrustq/shared';
import { choiceValue, type StatusChoice, statusChoices } from '../status/team-statuses';

/**
 * What the mapping of an import starts from, and what is sent to the API. Every select of the form holds a string: the
 * person's own picks, and the default where they made none. Plain TypeScript with no React.
 */

/** A label of the source: the one of its name (made when there is none), no label, or one of the workspace by ID. */
export const SAME_NAME = 'same-name';
export const SKIP = 'skip';
/** A person of the source nobody here stands for. */
export const UNASSIGNED = 'unassigned';

export interface Picks {
  readonly statuses: Readonly<Record<string, string>>;
  readonly labels: Readonly<Record<string, string>>;
  readonly people: Readonly<Record<string, string>>;
}

export const noPicks: Picks = { statuses: {}, labels: {}, people: {} };

/** The statuses an imported issue can get in a team: its own (or the categories), Duplicate, and Triage where it is on. */
export function importStatusChoices(
  rows: readonly SyncRow<'team_status'>[],
  triageEnabled: boolean,
): readonly StatusChoice[] {
  return [
    ...(triageEnabled ? [{ category: 'triage' as const, name: 'Triage' }] : []),
    ...statusChoices(rows),
    { category: 'duplicate' as const, name: 'Duplicate' },
  ];
}

const lower = (value: string) => value.trim().toLowerCase();

/** The choice of the source state's name, else the first of the status proposed for it. */
export function defaultStatus(
  state: { name: string; suggested: IssueStatus },
  choices: readonly StatusChoice[],
): StatusChoice | undefined {
  return (
    choices.find((choice) => lower(choice.name) === lower(state.name)) ??
    choices.find((choice) => choice.category === state.suggested) ??
    choices.find((choice) => choice.category === 'backlog')
  );
}

export function statusValue(
  state: ImportPreview['states'][number],
  choices: readonly StatusChoice[],
  picks: Picks,
): string {
  const picked = picks.statuses[state.key];
  if (picked && choices.some((choice) => choiceValue(choice) === picked)) return picked;
  const found = defaultStatus(state, choices);
  return found ? choiceValue(found) : state.suggested;
}

/** The person picked, else the one suggested; unassigned where neither can see the project. */
export function personValue(
  person: ImportPreview['people'][number],
  viewers: ReadonlySet<string>,
  picks: Picks,
): string {
  const wanted = picks.people[person.key] ?? person.suggestedUserId ?? UNASSIGNED;
  return viewers.has(wanted) ? wanted : UNASSIGNED;
}

export function startBody(
  preview: ImportPreview,
  projectId: string,
  choices: readonly StatusChoice[],
  viewers: ReadonlySet<string>,
  picks: Picks,
): StartDataImport {
  return {
    projectId,
    statuses: preview.states.map((state) => {
      const value = statusValue(state, choices, picks);
      const choice = choices.find((found) => choiceValue(found) === value);
      return {
        key: state.key,
        status: choice?.category ?? state.suggested,
        ...(choice?.id ? { statusId: choice.id } : {}),
      };
    }),
    labels: preview.labels.flatMap<StartDataImport['labels'][number]>((label) => {
      const value = picks.labels[label.key] ?? SAME_NAME;
      if (value === SAME_NAME) return [];
      return [value === SKIP ? { key: label.key, action: 'skip' } : { key: label.key, action: 'map', labelId: value }];
    }),
    people: preview.people.flatMap((person) => {
      const userId = personValue(person, viewers, picks);
      return userId === UNASSIGNED ? [] : [{ key: person.key, userId }];
    }),
  };
}

/** How far a running import is, in words, and as a share of the bar; `null` where the total is not known. */
export function progressText(progress: DataImport['progress'], source: string): { text: string; value: number | null } {
  if (!progress || progress.phase === 'queued') return { text: 'Waiting to start…', value: null };
  const { phase, done, total } = progress;
  if (phase === 'reading') {
    return { text: `Reading from ${source}… ${done > 0 ? `${done} items so far` : ''}`.trim(), value: null };
  }
  const share = total > 0 ? Math.round((done / total) * 100) : null;
  if (phase === 'labels') return { text: 'Making labels…', value: 0 };
  if (phase === 'relations') return { text: 'Linking issues…', value: 100 };
  return { text: `Importing issues: ${done} of ${total}`, value: share };
}

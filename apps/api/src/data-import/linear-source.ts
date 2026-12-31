import type { IssuePriority, IssueStatus } from '@thrustq/shared';
import { IMPORT_MAX_COMMENTS, IMPORT_MAX_ISSUES, type ImportContainer } from '@thrustq/shared/data-import';
import { labelColor } from './import-text.js';
import {
  type SourceClient,
  type SourceComment,
  type SourceData,
  SourceError,
  type SourceIssue,
  type SourceLabel,
  type SourcePerson,
  type SourceRelation,
  type SourceState,
} from './source.js';
import { type HttpOptions, isRecord, orNull, records, send, text } from './source-http.js';

// Linear's GraphQL API with a personal API key (Settings → Security & access). Nothing is written to Linear. The pages
// are small because Linear limits the cost of one query; a list longer than its first page is read to the end.

export const LINEAR_API_URL = 'https://api.linear.app/graphql';

const ISSUES_PAGE = 20;
const FIRST = { comments: 25, labels: 20, relations: 20 } as const;

const PAGE_INFO = 'pageInfo { hasNextPage endCursor }';
const PERSON = 'id name displayName email';
const FIELDS = {
  comments: 'id body createdAt url parent { id } user { name displayName } botActor { name } externalUser { name }',
  labels: 'name color',
  relations: 'type issue { id identifier } relatedIssue { id identifier }',
} as const;
type Connection = keyof typeof FIELDS;

const connection = (name: Connection, args: string) => `${name}(${args}) { nodes { ${FIELDS[name]} } ${PAGE_INFO} }`;

const ISSUE_FIELDS = `id identifier title description url createdAt completedAt canceledAt archivedAt trashed dueDate priority estimate
  state { id name type }
  team { key name }
  project { name }
  cycle { number name startsAt endsAt }
  assignee { ${PERSON} }
  creator { name displayName }
  parent { id identifier }
  ${connection('labels', `first: ${FIRST.labels}`)}
  ${connection('relations', `first: ${FIRST.relations}`)}
  ${connection('comments', `first: ${FIRST.comments}`)}`;

export const LINEAR_QUERIES = {
  Teams: `query Teams($after: String) { teams(first: 100, after: $after) { nodes { id key name private } ${PAGE_INFO} } }`,
  Issues: `query Issues($team: ID!, $after: String) {
    issues(first: ${ISSUES_PAGE}, after: $after, includeArchived: true, orderBy: createdAt, filter: { team: { id: { eq: $team } } }) {
      nodes { ${ISSUE_FIELDS} } ${PAGE_INFO} } }`,
  IssueMore_comments: `query IssueMore_comments($id: String!, $after: String) { issue(id: $id) { ${connection('comments', 'first: 50, after: $after')} } }`,
  IssueMore_labels: `query IssueMore_labels($id: String!, $after: String) { issue(id: $id) { ${connection('labels', 'first: 50, after: $after')} } }`,
  IssueMore_relations: `query IssueMore_relations($id: String!, $after: String) { issue(id: $id) { ${connection('relations', 'first: 50, after: $after')} } }`,
} as const;

const PRIORITIES: readonly IssuePriority[] = ['none', 'urgent', 'high', 'medium', 'low'];

/** The status proposed for a workflow state: its type, and "review" in its name. */
function suggested(type: string, name: string): IssueStatus {
  if (type === 'backlog') return 'backlog';
  if (type === 'unstarted') return 'todo';
  if (type === 'started') return /review/i.test(name) ? 'in_review' : 'in_progress';
  if (type === 'completed') return 'done';
  if (type === 'triage') return 'triage';
  if (type === 'duplicate' || /^duplicate$/i.test(name)) return 'duplicate';
  return type === 'canceled' ? 'canceled' : 'backlog';
}

const day = (value: string): string => value.slice(0, 10);

const person = (value: unknown): string =>
  isRecord(value) ? text(value.displayName) || text(value.name) || 'unknown' : 'unknown';

interface Page {
  readonly nodes: Record<string, unknown>[];
  readonly next: string | null;
}

function page(value: unknown): Page {
  if (!isRecord(value) || !Array.isArray(value.nodes)) throw new SourceError('source_unavailable');
  const info = isRecord(value.pageInfo) ? value.pageInfo : {};
  return { nodes: records(value.nodes), next: info.hasNextPage === true ? orNull(info.endCursor) : null };
}

export class LinearSource implements SourceClient {
  constructor(
    private readonly token: string,
    private readonly http: HttpOptions,
  ) {}

  async containers(): Promise<ImportContainer[]> {
    const teams: ImportContainer[] = [];
    let after: string | null = null;
    do {
      const data: Record<string, unknown> = await this.query('Teams', { after });
      const found = page(data.teams);
      for (const team of found.nodes) {
        teams.push({
          id: text(team.id),
          name: `${text(team.name)} (${text(team.key)})`,
          private: team.private === true,
        });
      }
      after = found.next;
    } while (after !== null && teams.length < 1000);
    return teams.filter((team) => team.id !== '');
  }

  async read(teamId: string, onRead: (count: number) => Promise<void>): Promise<SourceData> {
    const rows: { raw: Record<string, unknown>; lists: Record<Connection, Record<string, unknown>[]> }[] = [];
    let after: string | null = null;
    let count = 0;
    let comments = 0;
    do {
      const data: Record<string, unknown> = await this.query('Issues', { team: teamId, after });
      const found = page(data.issues);
      for (const raw of found.nodes) {
        // Trashed issues are left out, as in the command-line importer.
        if (raw.trashed === true) continue;
        const lists = {
          comments: await this.rest(raw, 'comments'),
          labels: await this.rest(raw, 'labels'),
          relations: await this.rest(raw, 'relations'),
        };
        comments += lists.comments.length;
        rows.push({ raw, lists });
      }
      if (rows.length > IMPORT_MAX_ISSUES || comments > IMPORT_MAX_COMMENTS) throw new SourceError('too_large');
      count = rows.length + comments;
      await onRead(count);
      after = found.next;
    } while (after !== null);

    const states = new Map<string, SourceState>();
    const labels = new Map<string, SourceLabel>();
    const people = new Map<string, SourcePerson>();
    const relations: SourceRelation[] = [];
    const known = new Set(rows.map(({ raw }) => text(raw.id)));
    const issues = rows
      .sort((a, b) => text(a.raw.createdAt).localeCompare(text(b.raw.createdAt)))
      .map(({ raw, lists }): SourceIssue => {
        const id = text(raw.id);
        const state = isRecord(raw.state) ? raw.state : {};
        const stateKey = text(state.id) || text(state.name);
        const stateName = text(state.name) || 'Unknown';
        states.set(stateKey, { key: stateKey, name: stateName, suggested: suggested(text(state.type), stateName) });
        const assignee = isRecord(raw.assignee) ? raw.assignee : null;
        const assigneeKey = assignee ? orNull(assignee.id) : null;
        if (assignee && assigneeKey) {
          const email = orNull(assignee.email);
          people.set(assigneeKey, { key: assigneeKey, name: person(assignee), ...(email ? { email } : {}) });
        }
        const labelKeys = lists.labels.flatMap((entry) => {
          const name = text(entry.name);
          if (name === '') return [];
          const key = name.toLowerCase();
          if (!labels.has(key)) labels.set(key, { key, name, color: labelColor(text(entry.color)) });
          return [key];
        });
        for (const entry of lists.relations) {
          const type = entry.type;
          const other = isRecord(entry.relatedIssue) ? text(entry.relatedIssue.id) : '';
          if (!known.has(other) || other === id) continue;
          if (type === 'blocks' || type === 'related' || type === 'duplicate') {
            relations.push({
              type: type === 'duplicate' ? 'duplicate_of' : type,
              fromExternalId: id,
              toExternalId: other,
            });
          }
        }

        const team = isRecord(raw.team) ? raw.team : {};
        const project = isRecord(raw.project) ? orNull(raw.project.name) : null;
        const cycle = isRecord(raw.cycle) ? raw.cycle : null;
        const estimate = typeof raw.estimate === 'number' ? raw.estimate : null;
        const due = orNull(raw.dueDate);
        const facts = [`Opened ${day(text(raw.createdAt))} by ${person(raw.creator)}`];
        const completed = orNull(raw.completedAt);
        const canceled = orNull(raw.canceledAt);
        const archived = orNull(raw.archivedAt);
        if (completed) facts.push(`Completed ${day(completed)}`);
        if (canceled) facts.push(`Canceled ${day(canceled)}`);
        if (archived) facts.push(`Archived in Linear ${day(archived)}`);
        facts.push(`Linear state: ${stateName}`, `Linear team: ${text(team.name)} (${text(team.key)})`);
        if (project) facts.push(`Linear project: ${project}`);
        if (assignee) facts.push(`Assignee: ${person(assignee)}`);
        if (estimate !== null) facts.push(`Estimate: ${estimate}`);
        if (cycle) {
          const range =
            orNull(cycle.startsAt) && orNull(cycle.endsAt)
              ? ` (${day(text(cycle.startsAt))} to ${day(text(cycle.endsAt))})`
              : '';
          facts.push(`Cycle: ${orNull(cycle.name) ?? `Cycle ${cycle.number}`}${range}`);
        }
        if (due) facts.push(`Due ${due}`);

        const parent = isRecord(raw.parent) ? text(raw.parent.id) : '';
        return {
          externalId: id,
          ref: text(raw.identifier),
          url: text(raw.url),
          title: text(raw.title),
          body: text(raw.description),
          facts,
          createdAt: text(raw.createdAt),
          stateKey,
          labelKeys: [...new Set(labelKeys)],
          assigneeKey,
          priority: typeof raw.priority === 'number' ? (PRIORITIES[raw.priority] ?? 'none') : null,
          estimate,
          dueDate: due,
          parentExternalId: known.has(parent) ? parent : null,
          comments: lists.comments
            .map((entry): SourceComment => {
              const bot = isRecord(entry.botActor) ? orNull(entry.botActor.name) : null;
              const external = isRecord(entry.externalUser) ? orNull(entry.externalUser.name) : null;
              return {
                externalId: text(entry.id),
                author: isRecord(entry.user) ? person(entry.user) : (bot ?? external ?? 'unknown'),
                createdAt: text(entry.createdAt),
                url: text(entry.url),
                body: text(entry.body),
                parentExternalId: isRecord(entry.parent) ? orNull(entry.parent.id) : null,
              };
            })
            .sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
        };
      });

    return {
      states: [...states.values()],
      labels: [...labels.values()].sort((a, b) => a.key.localeCompare(b.key)),
      people: [...people.values()].sort((a, b) => a.name.localeCompare(b.name)),
      issues,
      relations,
      pullRequests: 0,
    };
  }

  /** A connection of an issue, read to its end. */
  private async rest(issue: Record<string, unknown>, name: Connection): Promise<Record<string, unknown>[]> {
    const first = page(issue[name]);
    const all = [...first.nodes];
    let after = first.next;
    while (after !== null) {
      const data: Record<string, unknown> = await this.query(`IssueMore_${name}`, { id: issue.id, after });
      const found = page(isRecord(data.issue) ? data.issue[name] : null);
      all.push(...found.nodes);
      if (all.length > IMPORT_MAX_COMMENTS) throw new SourceError('too_large');
      after = found.next;
    }
    return all;
  }

  private async query(
    operationName: keyof typeof LINEAR_QUERIES,
    variables: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    const codes = (body: unknown) =>
      (isRecord(body) ? records(body.errors) : []).map((error) =>
        isRecord(error.extensions) ? text(error.extensions.code) : '',
      );
    const { response, body } = await send(
      LINEAR_API_URL,
      {
        method: 'POST',
        // A personal API key goes in as it is, without `Bearer`.
        headers: { Authorization: this.token, 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ operationName, query: LINEAR_QUERIES[operationName], variables }),
      },
      this.http,
      (answer) => codes(answer).includes('RATELIMITED'),
    );
    if (response.status === 401 || codes(body).includes('AUTHENTICATION_ERROR')) {
      throw new SourceError('token_rejected');
    }
    if (response.status === 403 || codes(body).includes('FORBIDDEN')) throw new SourceError('no_access');
    // An answer with errors is not imported half: the whole read fails, and can be tried again.
    if (!response.ok || !isRecord(body) || !isRecord(body.data) || records(body.errors).length > 0) {
      throw new SourceError('source_unavailable');
    }
    return body.data;
  }
}

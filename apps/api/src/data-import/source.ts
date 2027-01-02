import type { IssuePriority, IssueStatus, LabelColor } from '@thrustq/shared';
import type { ImportContainer, ImportErrorCode, ImportSourceKind } from '@thrustq/shared/data-import';

// What a source (GitHub, Linear) hands the import, in the plain shapes the rest of it works with.

export interface SourceState {
  readonly key: string;
  readonly name: string;
  /** What the preview proposes. */
  readonly suggested: IssueStatus;
}

export interface SourceLabel {
  /** The name in lower case: labels of one name are one label. */
  readonly key: string;
  readonly name: string;
  readonly color: LabelColor;
}

export interface SourcePerson {
  readonly key: string;
  readonly name: string;
  readonly email?: string;
}

export interface SourceComment {
  /** The source's lasting ID. */
  readonly externalId: string;
  readonly author: string;
  readonly createdAt: string;
  readonly url: string;
  readonly body: string;
  /** The first comment of the thread this one replies in. */
  readonly parentExternalId: string | null;
}

export interface SourceRelation {
  readonly type: 'blocks' | 'related' | 'duplicate_of';
  readonly fromExternalId: string;
  readonly toExternalId: string;
}

export interface SourceIssue {
  /** The source's lasting ID: it stays when the issue is renamed or moved. */
  readonly externalId: string;
  /** How a person names it: `#12`, `ENG-12`. */
  readonly ref: string;
  readonly url: string;
  readonly title: string;
  readonly body: string;
  /** Lines of the description's header, without what depends on the structure. */
  readonly facts: readonly string[];
  readonly createdAt: string;
  readonly stateKey: string;
  readonly labelKeys: readonly string[];
  readonly assigneeKey: string | null;
  readonly priority: IssuePriority | null;
  readonly estimate: number | null;
  readonly dueDate: string | null;
  readonly parentExternalId: string | null;
  /** Oldest first. */
  readonly comments: readonly SourceComment[];
}

export interface SourceData {
  readonly states: readonly SourceState[];
  readonly labels: readonly SourceLabel[];
  readonly people: readonly SourcePerson[];
  /** Oldest first. */
  readonly issues: readonly SourceIssue[];
  readonly relations: readonly SourceRelation[];
  readonly pullRequests: number;
}

export interface SourceClient {
  /** The repositories or teams the token can read. A call that succeeds says the token works. */
  containers(): Promise<ImportContainer[]>;
  /** Everything of one container. `onRead` hears how many issues and comments were read so far. */
  read(containerId: string, onRead: (count: number) => Promise<void>): Promise<SourceData>;
}

/** What a header calls the source. */
export const SOURCE_NAMES: Readonly<Record<ImportSourceKind, string>> = { github: 'GitHub', linear: 'Linear' };

/** A failure of the source. Its message is the code alone: nothing the source sent, and never the token. */
export class SourceError extends Error {
  constructor(readonly code: ImportErrorCode) {
    super(`import source: ${code}`);
    this.name = 'SourceError';
  }
}

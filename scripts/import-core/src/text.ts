// What every importer needs from the text side: the limits of the API, how text is cut, how a label gets one of the five
// colours, the mapping file, and the header that is the identity of an imported issue. Nothing here reads or writes.

/** The values of the issue API (`packages/shared`). */
export type IssueStatus =
  | 'triage'
  | 'backlog'
  | 'todo'
  | 'in_progress'
  | 'in_review'
  | 'done'
  | 'canceled'
  | 'duplicate';
export type IssuePriority = 'urgent' | 'high' | 'medium' | 'low' | 'none';
export type LabelColor = 'red' | 'blue' | 'purple' | 'orange' | 'green';
/** How one issue reads a relation to another. The other end reads it turned around. */
export type RelationSide = 'blocks' | 'blocked_by' | 'related' | 'duplicate_of' | 'duplicated_by';

/** The limits of the API (`packages/shared`): a title is at most 255 characters, a description or comment 100,000. */
export const TITLE_MAX = 255;
export const TEXT_MAX = 100_000;
export const LABEL_NAME_MAX = 80;

export interface Mapping {
  /** The team whose Triage project takes the issues no label maps to a project. */
  readonly triageTeam: string;
  /** The source's label (any case) to the name or prefix of a Thrustq project. The first label listed here wins. */
  readonly projects: Readonly<Record<string, string>>;
}

/** Checks the owner's mapping file and says what is wrong with it in one message. */
export function parseMapping(value: unknown): Mapping {
  const problems: string[] = [];
  const record = typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
  const triageTeam = typeof record.triageTeam === 'string' ? record.triageTeam.trim() : '';
  if (triageTeam === '') problems.push('"triageTeam" must be the name of a team');
  const projects: Record<string, string> = {};
  if (typeof record.projects !== 'object' || record.projects === null || Array.isArray(record.projects)) {
    problems.push('"projects" must map a label of the source to the name or prefix of a project');
  } else {
    for (const [label, project] of Object.entries(record.projects)) {
      if (typeof project !== 'string' || project.trim() === '') problems.push(`"projects.${label}" must be a name`);
      else projects[label] = project.trim();
    }
  }
  const unknown = Object.keys(record).filter((key) => key !== 'triageTeam' && key !== 'projects');
  if (unknown.length > 0) problems.push(`unknown key ${unknown.map((key) => `"${key}"`).join(', ')}`);
  if (problems.length > 0) throw new Error(`The mapping file is not valid: ${problems.join('; ')}`);
  return { triageTeam, projects };
}

// Thrustq has five label colours. A label of the source gets the one of its hue (yellow counts as orange, pink as purple,
// grey and white as blue), so the same label always gets the same colour.
export function labelColor(hex: string): LabelColor {
  const found = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex.trim());
  if (!found) return 'blue';
  const [r, g, b] = [found[1], found[2], found[3]].map((part) => Number.parseInt(part ?? '0', 16) / 255) as [
    number,
    number,
    number,
  ];
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const spread = max - min;
  // Grey, white and black have no hue.
  if (spread < 0.12) return 'blue';
  let hue: number;
  if (max === r) hue = (60 * ((g - b) / spread) + 360) % 360;
  else if (max === g) hue = 60 * ((b - r) / spread) + 120;
  else hue = 60 * ((r - g) / spread) + 240;
  if (hue < 20 || hue >= 345) return 'red';
  if (hue < 70) return 'orange';
  if (hue < 185) return 'green';
  if (hue < 250) return 'blue';
  return 'purple';
}

/** Cuts text to `max` characters (code points) with an ellipsis, so a limit never loses the whole import of an issue. */
export function clip(value: string, max: number): string {
  const points = [...value];
  return points.length <= max ? value : `${points.slice(0, max - 1).join('')}…`;
}

/**
 * Imported text is not meant to mention anyone in Thrustq. A `mention:` scheme in it gets a capital letter, which
 * `parseMentions` (`packages/shared`) does not read. The text stays readable and keeps its length, and a second pass
 * changes nothing.
 */
export const defuseMentions = (value: string): string => value.replace(/mention:(?=[0-9a-fA-F-]{36})/g, 'Mention:');

/** The first line of a text, without its end. */
export const firstLine = (value: string): string => value.split('\n', 1)[0] ?? '';

export const isoDay = (value: string): string => value.slice(0, 10);

/**
 * The line an importer finds its own issues by: `Imported from <source> <id> · <url>`, the first line of every
 * description. `id` is what the source calls the issue (`#42`, `ENG-42`).
 */
export const headerLine = (source: string, id: string, url: string): string => `Imported from ${source} ${id} · ${url}`;

/** What every description of this source starts with, to search the workspace for the issues an earlier run made. */
export const existingQuery = (source: string): string => `Imported from ${source}`;

export const escapeRegExp = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * A `markerPattern` (`PlannedComment`) for the first line `**author** commented on <day> · [<source>](<link>)`,
 * whoever the author is. `link` is the source of a regular expression.
 */
export const commentLinePattern = (source: string, link: string): RegExp =>
  new RegExp(`^\\*\\*.*\\*\\* commented on \\d{4}-\\d{2}-\\d{2} · \\[${escapeRegExp(source)}\\]\\(${link}\\)$`);

/** The id and the url in the first line of a description when it is the header of `source`; else null. */
export function parseHeader(source: string, description: string): { readonly id: string; readonly url: string } | null {
  const escaped = escapeRegExp(source);
  const found = new RegExp(`^Imported from ${escaped} (\\S+) · (\\S+)$`).exec(firstLine(description).trim());
  return found?.[1] !== undefined && found[2] !== undefined ? { id: found[1], url: found[2] } : null;
}

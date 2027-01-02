import { ISSUE_TITLE_MAX_LENGTH, type LabelColor, MARKDOWN_MAX_LENGTH, NAME_MAX_LENGTH } from '@thrustq/shared';
import type { ImportSourceKind } from '@thrustq/shared/data-import';
import { SOURCE_NAMES, type SourceComment, type SourceIssue } from './source.js';

// The text of what is imported. The header and the first line of a comment are the ones the command-line importers
// write (`scripts/import-core`, docs/guides/import-github.md), so an issue one of them made is recognized here.

/** Text the database can hold: no U+0000, no lone surrogate. */
export const storable = (value: string): string => value.replace(/\p{Surrogate}/gu, '\uFFFD').replaceAll('\u0000', '');

/** Cuts to `max` code points, with an ellipsis. */
export function clip(value: string, max: number): string {
  const points = [...value];
  return points.length <= max ? value : `${points.slice(0, max - 1).join('')}…`;
}

/**
 * Imported text mentions nobody: a `mention:` scheme gets a capital letter, which `parseMentions` does not read.
 */
export const defuseMentions = (value: string): string => value.replace(/mention:(?=[0-9a-fA-F-]{36})/g, 'Mention:');

const clean = (value: string): string => defuseMentions(storable(value));

/** One of the five label colours, by the hue of the source's colour. */
export function labelColor(hex: string): LabelColor {
  const found = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex.trim());
  if (!found) return 'blue';
  const [r = 0, g = 0, b = 0] = found.slice(1).map((part) => Number.parseInt(part, 16) / 255);
  const max = Math.max(r, g, b);
  const spread = max - Math.min(r, g, b);
  if (spread < 0.12) return 'blue';
  const hue =
    max === r
      ? (60 * ((g - b) / spread) + 360) % 360
      : max === g
        ? 60 * ((b - r) / spread) + 120
        : 60 * ((r - g) / spread) + 240;
  if (hue < 20 || hue >= 345) return 'red';
  if (hue < 70) return 'orange';
  if (hue < 185) return 'green';
  if (hue < 250) return 'blue';
  return 'purple';
}

export const issueTitle = (source: ImportSourceKind, issue: SourceIssue): string =>
  clip(storable(issue.title).trim() || `${SOURCE_NAMES[source]} issue ${issue.ref}`, ISSUE_TITLE_MAX_LENGTH).trim();

export const labelName = (name: string): string => clip(storable(name).trim(), NAME_MAX_LENGTH).trim();

export const headerLine = (source: ImportSourceKind, issue: Pick<SourceIssue, 'ref' | 'url'>): string =>
  `Imported from ${SOURCE_NAMES[source]} ${issue.ref} · ${issue.url}`;

/** The header, the facts Thrustq has no field for, then the source's text unchanged. */
export function issueDescription(source: ImportSourceKind, issue: SourceIssue, parents: readonly string[]): string {
  const facts = [...issue.facts];
  if (parents.length > 0) facts.push(`${SOURCE_NAMES[source]} parents: ${parents.join(' › ')}`);
  const header = [headerLine(source, issue), '', ...facts.map((fact) => `- ${fact}`)].join('\n');
  const body = issue.body.trim() === '' ? '' : `\n\n---\n\n${issue.body}`;
  return clip(clean(`${header}${body}`), MARKDOWN_MAX_LENGTH);
}

/** The author is not a Thrustq user, so the name and the date are the first line. */
export function commentBody(source: ImportSourceKind, comment: SourceComment): string {
  const head = `**${comment.author}** commented on ${comment.createdAt.slice(0, 10)} · [${SOURCE_NAMES[source]}](${comment.url})`;
  const text = comment.body.trim() === '' ? '_(no text)_' : comment.body;
  return clip(clean(`${head}\n\n${text}`), MARKDOWN_MAX_LENGTH);
}

/**
 * What of an issue's address stays when it is renamed: Linear puts the title's slug at its end. GitHub's is written in
 * any case.
 */
export function urlIdentity(source: ImportSourceKind, url: string): string {
  if (source === 'github') return url.toLowerCase();
  return /^https:\/\/linear\.app\/[^/]+\/issue\/[A-Za-z0-9]+-\d+/.exec(url)?.[0] ?? url;
}

/** The address in the header of an imported description, or null. */
export function headerUrl(source: ImportSourceKind, description: string): string | null {
  const first = description.split('\n', 1)[0]?.trim() ?? '';
  const found = new RegExp(`^Imported from ${SOURCE_NAMES[source]} \\S+ · (\\S+)$`).exec(first);
  return found?.[1] ?? null;
}

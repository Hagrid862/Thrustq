/**
 * Copy prompt (F18, D26, #127): the Markdown an AI coding agent is given for one issue. Built only from the local copy
 * and only from what the person copying can see (the permission rule): the issue's project, and for each related issue
 * its own project, are checked with `canSeeProject`, so a parent or sub-issue in a private project the person isn't in is
 * left out, never named, even if a stale row of it is still in the copy. The comments are the issue's own, so they are
 * visible with it. A relation (P15) is listed only when the issue at its other end is one the person sees the same way,
 * so a relation to a hidden issue is never in the prompt, and nothing counts it. The format is fixed in the MVP (a template is Later); a snapshot test pins it.
 */

import {
  type IssueRelationSide,
  issueRelationSide,
  issueRelationSideSchema,
  otherIssueOfRelation,
  type SyncRow,
} from '@thrustq/shared';
import { priorityNames } from '../../components/priority-icon';
import { selectStatusName } from '../status/team-statuses';
import {
  canSeeProject,
  type Query,
  selectCommentAuthor,
  selectIssueLabels,
  selectUser,
  selectWorkspaceRole,
} from '../store';
import { issueKey } from './issue-key';

type Related = { issue: SyncRow<'issue'>; key: string };

/** How a relation is named in the prompt, the glossary's words: the side the issue itself reads it from. */
const relationNames: Record<IssueRelationSide, string> = {
  blocks: 'Blocks',
  blocked_by: 'Blocked by',
  related: 'Related to',
  duplicate_of: 'Duplicate of',
  duplicated_by: 'Duplicated by',
};
const relationOrder = issueRelationSideSchema.options;

/** `2026-12-12 10:00 UTC`: the same text for everyone, whatever their time zone. */
function when(timestamp: string): string {
  const date = new Date(timestamp);
  return Number.isNaN(date.getTime()) ? timestamp : `${date.toISOString().slice(0, 16).replace('T', ' ')} UTC`;
}

/** The text of a block, trimmed; empty text is "None" so a section never reads as cut off. */
function text(value: string): string {
  return value.trim() || '_None_';
}

/**
 * Escapes headings in user text, so a description's `# Title` can't pose as a section of the prompt: CommonMark counts
 * up to three leading spaces and a bare `#` as a heading too.
 */
function quote(value: string): string {
  return text(value)
    .split('\n')
    .map((line) => (/^ {0,3}#{1,6}(\s|$)/.test(line) ? line.replace(/^( *)/, '$1\\') : line))
    .join('\n');
}

/**
 * The prompt for an issue, or `null` when there is nothing the person may copy: no such issue, no project in the copy,
 * or a project they can't see. `link` is the absolute address of the issue.
 */
export function buildIssuePrompt(
  query: Query,
  { issueId, userId, link }: { issueId: string; userId: string; link: string },
): string | null {
  const issue = query.row('issue', issueId);
  const project = issue && query.row('project', issue.project_id);
  if (!issue || !project) return null;
  const role = selectWorkspaceRole(query, userId);
  if (!canSeeProject(query, project, userId, role)) return null;

  /** An issue related to this one, only when its own project is one the person sees. */
  const visible = (id: string): Related | null => {
    const related = query.row('issue', id);
    const relatedProject = related && query.row('project', related.project_id);
    if (!related || !relatedProject || !canSeeProject(query, relatedProject, userId, role)) return null;
    return { issue: related, key: issueKey(relatedProject.prefix, related) };
  };

  const key = issueKey(project.prefix, issue);
  const assignee = issue.assignee_id ? selectUser(query, issue.assignee_id) : undefined;
  const labels = selectIssueLabels(query, issue.id).map((label) => label.name);
  const lines: string[] = [
    `# ${key}: ${issue.title.trim() || 'Untitled'}`,
    '',
    `- ID: ${key}`,
    `- Link: ${link}`,
    `- Project: ${project.name} (${project.prefix})`,
    `- Status: ${selectStatusName(query, issue)}`,
    `- Priority: ${priorityNames[issue.priority]}`,
    `- Assignee: ${assignee ? assignee.name?.trim() || assignee.email : 'Unassigned'}`,
    `- Labels: ${labels.length > 0 ? labels.join(', ') : 'None'}`,
    '',
    '## Description',
    '',
    quote(issue.description),
  ];

  const parent = issue.parent_id ? visible(issue.parent_id) : null;
  if (parent) {
    lines.push(
      '',
      '## Parent issue',
      '',
      `${parent.key}: ${parent.issue.title.trim()} (${selectStatusName(query, parent.issue)})`,
    );
  }

  const subIssues = query
    .ids('issuesByParent', issue.id)
    .map(visible)
    .filter((related): related is Related => related !== null);
  if (subIssues.length > 0) {
    lines.push('', '## Sub-issues');
    for (const sub of subIssues) {
      lines.push(
        '',
        `### ${sub.key}: ${sub.issue.title.trim()}`,
        '',
        `Status: ${selectStatusName(query, sub.issue)}`,
        '',
        quote(sub.issue.description),
      );
    }
  }

  const relations = query
    .rows('issue_relation')
    .flatMap((relation) => {
      const side = issueRelationSide(relation, issue.id);
      const otherId = otherIssueOfRelation(relation, issue.id);
      const other = side && otherId ? visible(otherId) : null;
      return side && other ? [{ side, other, relation }] : [];
    })
    .sort(
      (a, b) =>
        relationOrder.indexOf(a.side) - relationOrder.indexOf(b.side) ||
        a.relation.created_at.localeCompare(b.relation.created_at) ||
        a.relation.id.localeCompare(b.relation.id),
    );
  if (relations.length > 0) {
    lines.push('', '## Relations', '');
    for (const { side, other } of relations) {
      lines.push(
        `- ${relationNames[side]}: ${other.key}: ${other.issue.title.trim()} (${selectStatusName(query, other.issue)})`,
      );
    }
  }

  const comments = query.ids('commentsByIssue', issue.id).flatMap((id) => query.row('comment', id) ?? []);
  if (comments.length > 0) {
    lines.push('', '## Comments');
    for (const comment of comments) {
      const author = selectCommentAuthor(query, comment.author_id);
      lines.push('', `### ${author?.name ?? 'Someone'}, ${when(comment.created_at)}`, '', quote(comment.body));
    }
  }

  return `${lines.join('\n')}\n`;
}

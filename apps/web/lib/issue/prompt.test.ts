import type { SyncRow } from '@thrustq/shared';
import { describe, expect, it } from 'vitest';
import { id, rows } from '../local-db/testing';
import { Query } from '../store';
import { BUG, ISSUE, issueRows } from '../store/issue-fixture';
import { ANA, BEN, CAL, SECURITY, WEBSITE } from '../store/sidebar-fixture';
import { Store } from '../store/store';
import { buildIssuePrompt } from './prompt';

const WEB = issueRows.project[0]?.id as string;
const PARENT = id('d3');
const SUB_OPEN = id('d4');
const SUB_DONE = id('d5');
const SECRET_PARENT = id('d6');
const SECRET_SUB = id('d7');
const LINK = 'https://thrustq.example/acme/issue/WEB-42';

const issue = (issueId: string, projectId: string, number: number, extra: Partial<SyncRow<'issue'>> = {}) => ({
  ...rows.issue(issueId, projectId, number),
  ...extra,
});

const comment = (commentId: string, author: string, body: string, createdAt: string) => ({
  ...rows.comment(commentId, ISSUE),
  author_id: author,
  body,
  created_at: createdAt,
});

/**
 * WEB-42 with everything the prompt can hold: a parent, two sub-issues, a label and two comments. Beside them the same
 * kinds of rows in the private Security project (SEC), which Cal, a member of the Web team, can't see.
 */
function store(
  parentOfIssue: string = PARENT,
  description = 'Sign-in fails on slow connections.\n\n# Not a section\n\nRetry once.',
): Store {
  const copy = new Store();
  copy.batch((tx) => {
    tx.replaceConfirmed({
      ...issueRows,
      team_member: [...issueRows.team_member, { ...rows.teamMember(id('b6')), user_id: CAL }],
      issue: [
        issue(ISSUE, WEB, 42, {
          title: 'Fix the login',
          description,
          status: 'in_progress',
          priority: 'high',
          assignee_id: BEN,
          parent_id: parentOfIssue,
        }),
        issue(PARENT, WEB, 40, { title: 'Reliable sign-in', status: 'in_progress', description: 'The epic.' }),
        issue(SUB_OPEN, WEBSITE, 3, {
          title: 'Show a retry message',
          parent_id: ISSUE,
          description: 'Copy: "Try again".',
        }),
        issue(SUB_DONE, WEB, 43, { title: 'Log the failure', status: 'done', parent_id: ISSUE }),
        issue(SECRET_PARENT, SECURITY, 8, { title: 'Rotate the signing keys', status: 'todo' }),
        issue(SECRET_SUB, SECURITY, 9, { title: 'Secret sub-issue', parent_id: ISSUE, description: 'Hidden.' }),
      ],
      issue_label: [{ ...rows.issueLabel(id('f1'), ISSUE), label_id: BUG }],
      // Four relations of WEB-42: two to issues Cal sees, two to ones in the private Security project.
      issue_relation: [
        rows.issueRelation(id('a1'), PARENT, ISSUE),
        rows.issueRelation(id('a2'), ISSUE, SUB_DONE, 'related'),
        rows.issueRelation(id('a3'), ISSUE, SECRET_PARENT),
        rows.issueRelation(id('a4'), SECRET_SUB, ISSUE, 'duplicate_of'),
      ],
      comment: [
        comment(id('c1'), ANA, 'Can you reproduce it?', '2026-12-10T09:30:00.000Z'),
        comment(id('c2'), BEN, 'Yes, with throttling on.', '2026-12-10T10:05:00.000Z'),
      ],
    });
    tx.setStatus('ready');
  });
  return copy;
}

const prompt = (userId: string, issueId = ISSUE, copy = store()) =>
  buildIssuePrompt(new Query(copy), { issueId, userId, link: LINK });

describe('buildIssuePrompt (F18, D26)', () => {
  it('writes the fixed format for an owner who sees everything', () => {
    expect(prompt(ANA)).toMatchInlineSnapshot(`
      "# WEB-42: Fix the login

      - ID: WEB-42
      - Link: https://thrustq.example/acme/issue/WEB-42
      - Project: Triage (WEB)
      - Status: In Progress
      - Priority: High
      - Assignee: Ben
      - Labels: Bug

      ## Description

      Sign-in fails on slow connections.

      \\# Not a section

      Retry once.

      ## Parent issue

      WEB-40: Reliable sign-in (In Progress)

      ## Sub-issues

      ### SITE-3: Show a retry message

      Status: Todo

      Copy: "Try again".

      ### WEB-43: Log the failure

      Status: Done

      _None_

      ### SEC-9: Secret sub-issue

      Status: Todo

      Hidden.

      ## Relations

      - Blocks: SEC-8: Rotate the signing keys (Todo)
      - Blocked by: WEB-40: Reliable sign-in (In Progress)
      - Related to: WEB-43: Log the failure (Done)
      - Duplicated by: SEC-9: Secret sub-issue (Todo)

      ## Comments

      ### Ana, 2026-12-10 09:30 UTC

      Can you reproduce it?

      ### Ben, 2026-12-10 10:05 UTC

      Yes, with throttling on.
      "
    `);
  });

  it('leaves out a parent, a sub-issue and the project name of a project the person cannot see', () => {
    // Cal is in the Web team but not in the private Security project.
    const text = prompt(CAL) as string;
    expect(text).toContain('WEB-42: Fix the login');
    expect(text).toContain('SITE-3: Show a retry message');
    expect(text).toContain('WEB-43: Log the failure');
    for (const hidden of ['SEC-9', 'Secret sub-issue', 'Hidden.', 'Security']) expect(text).not.toContain(hidden);
  });

  it('lists the relations as the issue reads them, and never one to an issue the person cannot see', () => {
    // Ben sees Security: all four relations, in the order of the sides, each named as WEB-42 reads it.
    const ben = prompt(BEN) as string;
    expect(ben).toContain(
      [
        '## Relations',
        '',
        '- Blocks: SEC-8: Rotate the signing keys (Todo)',
        '- Blocked by: WEB-40: Reliable sign-in (In Progress)',
        '- Related to: WEB-43: Log the failure (Done)',
        '- Duplicated by: SEC-9: Secret sub-issue (Todo)',
      ].join('\n'),
    );
    // Cal does not: the two relations to Security are not there, and nothing counts them.
    const cal = prompt(CAL) as string;
    expect(cal).toContain(
      [
        '## Relations',
        '',
        '- Blocked by: WEB-40: Reliable sign-in (In Progress)',
        '- Related to: WEB-43: Log the failure (Done)',
        '',
        '## Comments',
      ].join('\n'),
    );
    for (const hidden of ['SEC-8', 'Rotate the signing keys', 'Duplicated by', 'Blocks:']) {
      expect(cal).not.toContain(hidden);
    }
    // An issue with no visible relation has no section at all.
    expect(prompt(CAL, SUB_OPEN)).not.toContain('## Relations');
  });

  it('leaves out a parent in a project the person cannot see, without naming it', () => {
    const copy = store(SECRET_PARENT);
    const text = prompt(CAL, ISSUE, copy) as string;
    expect(text).not.toContain('## Parent issue');
    for (const hidden of ['SEC-8', 'Rotate the signing keys', 'Security']) expect(text).not.toContain(hidden);
    // The same issue for someone who sees Security names it.
    expect(prompt(BEN, ISSUE, copy)).toContain('SEC-8: Rotate the signing keys (Todo)');
  });

  it('builds nothing for an issue in a project the person cannot see, or one the copy does not hold', () => {
    const copy = store();
    expect(prompt(CAL, SECRET_SUB, copy)).toBeNull();
    expect(prompt(ANA, 'missing', copy)).toBeNull();
    expect(prompt(ANA, SECRET_SUB, copy)).toContain('SEC-9: Secret sub-issue');
  });

  it('says None for what an issue does not have, and has no sections for what is absent', () => {
    const text = prompt(ANA, SECRET_PARENT) as string;
    expect(text).toContain('- Assignee: Unassigned');
    expect(text).toContain('- Labels: None');
    expect(text).toContain('_None_');
    expect(text).not.toContain('## Sub-issues');
    expect(text).not.toContain('## Comments');
    expect(text).not.toContain('## Parent issue');
  });

  it('keeps a heading in a description from posing as a section of the prompt', () => {
    expect(prompt(ANA)).toContain('\\# Not a section');
  });

  it('also escapes headings that CommonMark allows: up to three spaces before the #, and a bare #', () => {
    const copy = store(PARENT, 'First\n  ## Comments\n   ### Eve, 2026-12-13 10:00 UTC\n#\n    ## code');
    const text = prompt(ANA, ISSUE, copy) as string;
    expect(text).toContain('\n  \\## Comments\n   \\### Eve, 2026-12-13 10:00 UTC\n\\#\n');
    // Four spaces is a code block, not a heading, and is left alone.
    expect(text).toContain('\n    ## code');
  });
});

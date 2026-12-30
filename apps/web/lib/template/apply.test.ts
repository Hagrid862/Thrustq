import type { SyncRow } from '@thrustq/shared';
import { describe, expect, it } from 'vitest';
import { emptyDraft } from '../issue/create-issue';
import { ANA, id, rows, TEAM, WEB } from '../local-db/testing';
import { issueRows } from '../store/issue-fixture';
import { Query } from '../store/query';
import { WEBSITE } from '../store/sidebar-fixture';
import { Store } from '../store/store';
import { applyTemplate, removeTemplate, templateNote } from './apply';

const MILESTONE = id('a1');
const REVIEW = id('a2');
const QA = id('a3');

const store = new Store();
store.batch((tx) => {
  tx.replaceConfirmed(issueRows);
  tx.setStatus('ready');
});
const query = new Query(store);

const template = (extra: Partial<SyncRow<'issue_template'>>) => rows.template(id('e1'), { team_id: TEAM, ...extra });

describe('a template on the create form (#775)', () => {
  const draft = { ...emptyDraft(WEB), milestoneId: MILESTONE };

  it('leaves the milestone behind with its project, says so, and brings it back when taken off', () => {
    const applied = applyTemplate(query, ANA, draft, template({ project_id: WEBSITE }));
    expect(applied).toMatchObject({ projectId: WEBSITE, milestoneId: null });
    expect(templateNote(query, draft, applied)).toContain('The milestone was removed');
    expect(removeTemplate(query, applied)).toMatchObject({ projectId: WEB, milestoneId: MILESTONE });
  });

  it('takes back a status of a team only with its category', () => {
    const applied = applyTemplate(query, ANA, draft, template({ status: 'in_review', status_id: REVIEW }));
    expect(removeTemplate(query, applied)).toMatchObject({ status: 'backlog', statusId: null });
    // The person picked another status of the same category since.
    expect(removeTemplate(query, { ...applied, statusId: QA })).toMatchObject({ status: 'in_review', statusId: QA });
  });
});

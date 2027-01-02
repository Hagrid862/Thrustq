import { describe, expect, it } from 'vitest';
import {
  fromGithubText,
  GITHUB_BODY_MAX,
  type GithubSnapshot,
  githubStatusOf,
  type LocalSnapshot,
  marker,
  mergeIssue,
  plainMentions,
  statusFromGithub,
  toGithubBody,
} from './github-merge.js';
import { checksState, reviewState } from './github-pull-requests.service.js';

const github: GithubSnapshot = {
  title: 'Title',
  body: 'Text',
  state: 'open',
  stateReason: null,
  labels: ['bug'],
  assignees: [1],
};
const local: LocalSnapshot = {
  title: 'Title',
  description: 'Text',
  status: 'todo',
  labels: ['bug'],
  assigneeId: 'a',
};
const seen = { github, local };
const nothing = { addLabels: [], removeLabels: [] };

describe('mergeIssue', () => {
  it('does nothing when neither side changed', () => {
    expect(mergeIssue(github, local, seen, true)).toEqual({ toLocal: nothing, toGithub: nothing });
  });

  it('takes each side’s change across', () => {
    const merge = mergeIssue({ ...github, body: 'New' }, { ...local, title: 'Renamed' }, seen, true);
    expect(merge.toLocal).toMatchObject({ description: 'New' });
    expect(merge.toGithub).toMatchObject({ title: 'Renamed' });
  });

  it('sends Thrustq’s side of a field both changed', () => {
    const merge = mergeIssue({ ...github, title: 'Theirs' }, { ...local, title: 'Ours' }, seen, true);
    expect(merge.toGithub.title).toBe('Ours');
    expect(merge.toLocal.title).toBeUndefined();
  });

  it('sends nothing for a one-way sync, and overwrites nothing changed here', () => {
    const merge = mergeIssue({ ...github, title: 'Theirs', body: 'More' }, { ...local, title: 'Ours' }, seen, false);
    expect(merge).toEqual({ toLocal: { ...nothing, description: 'More' }, toGithub: nothing });
  });

  it('does not cut a longer description to what GitHub holds of it', () => {
    const long = { ...local, description: 'a'.repeat(GITHUB_BODY_MAX + 10) };
    const merge = mergeIssue({ ...github, body: 'Edited there' }, long, { github, local: long }, true);
    expect(merge.toLocal).toEqual({ ...nothing, tooLong: true });
  });

  it('merges labels one by one, case aside', () => {
    const merge = mergeIssue(
      { ...github, labels: ['BUG', 'docs'] },
      { ...local, labels: ['bug', 'urgent'] },
      seen,
      true,
    );
    expect(merge.toLocal).toMatchObject({ addLabels: ['docs'], removeLabels: [] });
    expect(merge.toGithub).toMatchObject({ addLabels: ['urgent'], removeLabels: [] });
  });

  it('does not take a move between open statuses for a change on GitHub', () => {
    const merge = mergeIssue(github, { ...local, status: 'in_review' }, seen, true);
    expect(merge.toGithub.status).toBeUndefined();
  });
});

describe('statuses', () => {
  it('maps the closed ones and leaves a matching one alone', () => {
    expect(githubStatusOf('done')).toEqual({ state: 'closed', stateReason: 'completed' });
    expect(githubStatusOf('duplicate')).toEqual({ state: 'closed', stateReason: 'not_planned' });
    expect(statusFromGithub({ state: 'closed', stateReason: 'completed' }, 'done')).toBeNull();
    expect(statusFromGithub({ state: 'open', stateReason: null }, 'in_progress')).toBeNull();
    expect(statusFromGithub({ state: 'open', stateReason: null }, 'done')).toBe('todo');
    expect(statusFromGithub({ state: 'closed', stateReason: 'not_planned' }, 'todo')).toBe('canceled');
  });
});

describe('text', () => {
  it('drops the app’s markers and Windows line endings', () => {
    expect(fromGithubText(`a\r\nb\n\n${marker('issue', '0193f500-0000-7000-8000-000000000001')}`)).toBe('a\nb');
  });

  it('sends a mention as the name alone', () => {
    expect(plainMentions('Hi [@Ann \\[dev\\]](mention:0193f500-0000-7000-8000-000000000001)!')).toBe('Hi Ann [dev]!');
  });

  it('cuts a text to what GitHub takes, keeping the tail', () => {
    const body = toGithubBody('x'.repeat(GITHUB_BODY_MAX + 10), 'tail');
    expect(body).toHaveLength(GITHUB_BODY_MAX);
    expect(body.endsWith('\n\ntail')).toBe(true);
  });

  it('keeps the start of a long comment, counting who wrote it in the limit', () => {
    const body = toGithubBody(`start ${'x'.repeat(GITHUB_BODY_MAX)}`, 'tail', 'Ann commented:\n\n');
    expect(body).toHaveLength(GITHUB_BODY_MAX);
    expect(body.startsWith('Ann commented:\n\nstart ')).toBe(true);
    expect(body.endsWith('\n\ntail')).toBe(true);
  });
});

describe('checks and reviews', () => {
  const none = { state: 'pending', total_count: 0 };

  it('adds up check runs and statuses', () => {
    expect(checksState([], none)).toBeNull();
    expect(checksState([{ status: 'completed', conclusion: 'success' }], none)).toBe('success');
    expect(checksState([{ status: 'in_progress' }], none)).toBe('pending');
    expect(checksState([{ status: 'completed', conclusion: 'success' }], { state: 'failure', total_count: 1 })).toBe(
      'failure',
    );
  });

  it('counts each reviewer’s last verdict, and nobody from outside a public repository', () => {
    const review = (id: number, state: string, author_association = 'MEMBER') => ({
      user: { id },
      state,
      author_association,
    });
    expect(reviewState([review(1, 'CHANGES_REQUESTED'), review(1, 'APPROVED')], true)).toBe('approved');
    expect(reviewState([review(1, 'APPROVED'), review(2, 'CHANGES_REQUESTED')], true)).toBe('changes_requested');
    expect(reviewState([review(1, 'APPROVED'), review(1, 'COMMENTED')], true)).toBe('approved');
    expect(reviewState([review(1, 'APPROVED'), review(1, 'DISMISSED')], true)).toBeNull();
    expect(reviewState([review(1, 'APPROVED', 'NONE')], false)).toBeNull();
  });
});

import { describe, expect, it, vi } from 'vitest';
import type { MutationOutcome } from '../sync';
import { dayLabel, progressSentence } from './format';
import { overviewFailureText, sendOverviewMutation } from './overview';

const rejected = (code: string) => ({ status: 'rejected', code, message: code }) as unknown as MutationOutcome;

describe('project overview rules', () => {
  it('says nothing for an applied change, and why a refused one was', () => {
    expect(overviewFailureText({ status: 'applied', result: {} }, 'milestone.create')).toBeNull();
    expect(overviewFailureText(rejected('archived'), 'milestone.create')).toBe(
      'This project is archived. Nothing was changed.',
    );
    expect(overviewFailureText(rejected('forbidden'), 'project.unarchive')).toBe(
      'Only owners and admins can unarchive a project.',
    );
    expect(overviewFailureText(rejected('forbidden'), 'project_update.edit')).toBe('You can’t change this.');
    expect(overviewFailureText(rejected('not_found'), 'milestone.update')).toBe(
      'This no longer exists, or you can no longer see it.',
    );
    expect(overviewFailureText(rejected('validation_failed'), 'project.set_overview')).toBe(
      'The target date can’t be before the start date.',
    );
    expect(overviewFailureText(rejected('validation_failed'), 'milestone.create')).toBe(
      'Couldn’t add the milestone. Try again.',
    );
  });

  it('never throws: no engine or a failed queue write is a failure to say', async () => {
    const args = { milestone_id: 'm' };
    expect(await sendOverviewMutation(null, 'milestone.delete', args)).toBe(
      'Couldn’t delete the milestone. Try again.',
    );
    const engine = { mutate: vi.fn(async () => Promise.reject(new Error('full'))) };
    expect(await sendOverviewMutation(engine, 'milestone.delete', args)).toBe(
      'Couldn’t delete the milestone. Try again.',
    );
  });

  it('writes days and progress', () => {
    expect(dayLabel(null)).toBeNull();
    // The year is said only when it isn't this one.
    expect(dayLabel(`${new Date().getFullYear()}-12-31`)).toBe('Dec 31');
    expect(dayLabel('2099-12-31')).toBe('Dec 31, 2099');
    expect(progressSentence({ done: 0, total: 0 })).toBe('No issues');
    expect(progressSentence({ done: 1, total: 3 })).toBe('1 of 3 done (33%)');
  });
});

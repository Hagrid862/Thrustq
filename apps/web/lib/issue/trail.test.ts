// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { clearTrails, issueTrail, rememberTrail } from './trail';

describe('the trail of the last list (#699)', () => {
  afterEach(clearTrails);

  it('keeps the last order per workspace until it is cleared', () => {
    rememberTrail('w', ['a', 'b']);
    rememberTrail('w', ['b', 'a']);
    expect(issueTrail('w')).toEqual(['b', 'a']);
    expect(issueTrail('other')).toEqual([]);
    clearTrails();
    expect(issueTrail('w')).toEqual([]);
  });

  it('reads what a reload left in the tab', () => {
    window.sessionStorage.setItem('thrustq-issue-trail:w', '["a"]');
    expect(issueTrail('w')).toEqual(['a']);
  });
});

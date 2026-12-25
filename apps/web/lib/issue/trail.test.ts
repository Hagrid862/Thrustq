// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { clearTrails, issueTrail, rememberTrail } from './trail';

describe('the trail of the last list (#699)', () => {
  afterEach(() => clearTrails());

  it('keeps the last order per workspace and person until it is cleared', () => {
    rememberTrail('w', 'ana', ['a', 'b']);
    rememberTrail('w', 'ana', ['b', 'a']);
    expect(issueTrail('w', 'ana')).toEqual(['b', 'a']);
    expect(issueTrail('other', 'ana')).toEqual([]);
    expect(issueTrail('w', 'ben')).toEqual([]);
    clearTrails();
    expect(issueTrail('w', 'ana')).toEqual([]);
  });

  it('forgets everyone but the person named', () => {
    rememberTrail('w', 'ana', ['a']);
    rememberTrail('w', 'ben', ['b']);
    clearTrails([{ workspaceId: 'w', userId: 'ben' }]);
    expect(issueTrail('w', 'ana')).toEqual([]);
    expect(issueTrail('w', 'ben')).toEqual(['b']);
  });

  it('reads what a reload left in the tab', () => {
    window.sessionStorage.setItem('thrustq-issue-trail:w:ana', '["a"]');
    expect(issueTrail('w', 'ana')).toEqual(['a']);
  });
});

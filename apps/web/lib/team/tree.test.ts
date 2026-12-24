import { describe, expect, it } from 'vitest';
import { nestTeams } from './tree';

const team = (id: string, parent_id: string | null = null) => ({ id, parent_id });
const listed = (teams: readonly { id: string; parent_id: string | null }[]) =>
  nestTeams(teams).map(({ team, sub }) => `${sub ? '- ' : ''}${team.id}`);

describe('nestTeams', () => {
  it('puts each sub-team under its parent, in the order they came in', () => {
    expect(listed([team('api', 'web'), team('apps'), team('design', 'web'), team('web')])).toEqual([
      'apps',
      'web',
      '- api',
      '- design',
    ]);
  });

  it('lists a sub-team on its own when its parent is not in the list', () => {
    expect(listed([team('api', 'web'), team('apps')])).toEqual(['api', 'apps']);
  });
});

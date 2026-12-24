import { describe, expect, it } from 'vitest';
import { projectLabel, sharedProjectNames } from './labels';

const project = (name: string, team_id: string) => ({ name, team_id });

describe('project labels', () => {
  const projects = [project('Triage', 'a'), project('Triage', 'b'), project('Website', 'a')];
  const shared = sharedProjectNames(projects);

  it('finds the names more than one project has', () => {
    expect(shared).toEqual(['Triage']);
  });

  it('adds the team to a shared name only', () => {
    expect(projectLabel(project('Triage', 'b'), shared, 'Web')).toBe('Triage (Web)');
    expect(projectLabel(project('Website', 'a'), shared, 'Web')).toBe('Website');
  });

  it('keeps the bare name while the team is not known', () => {
    expect(projectLabel(project('Triage', 'b'), shared, undefined)).toBe('Triage');
  });
});

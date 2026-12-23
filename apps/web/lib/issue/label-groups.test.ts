import type { SyncRow } from '@thrustq/shared';
import { describe, expect, it } from 'vitest';
import { applicableLabels, pickedLabels, withLabel } from './label-groups';

const label = (id: string, name: string, extra: Partial<SyncRow<'label'>> = {}): SyncRow<'label'> => ({
  id,
  workspace_id: 'w',
  name,
  color: 'blue',
  description: '',
  parent_id: null,
  is_group: false,
  created_at: '2026-12-01T00:00:00.000Z',
  updated_at: '2026-12-01T00:00:00.000Z',
  ...extra,
});

const labels = [
  label('type', 'Type', { is_group: true }),
  label('bug', 'Bug', { parent_id: 'type' }),
  label('feature', 'Feature', { parent_id: 'type' }),
  label('docs', 'Docs'),
  label('lost', 'Zed', { parent_id: 'gone' }),
];

describe('label groups', () => {
  it('lists every label but the groups, a grouped one with its group', () => {
    expect(applicableLabels(labels).map((entry) => entry.name)).toEqual([
      'Docs',
      'Type / Bug',
      'Type / Feature',
      'Zed',
    ]);
  });

  it('takes the other labels of the group off when one is put on', () => {
    expect(withLabel(labels, ['bug', 'docs'], 'feature')).toEqual(['docs', 'feature']);
    expect(withLabel(labels, ['bug'], 'docs')).toEqual(['bug', 'docs']);
  });

  it('applies the same rule to a multi-select, and leaves a removal alone', () => {
    expect(pickedLabels(labels, ['bug'], ['bug', 'feature'])).toEqual(['feature']);
    expect(pickedLabels(labels, ['bug', 'docs'], ['docs'])).toEqual(['docs']);
  });
});

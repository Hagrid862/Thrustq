// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { rememberWorkspaces } from '../sync/identity-hint';
import { unsentElsewhere, unsentElsewhereText } from './unsent-elsewhere';

const workspaces = [
  { id: 'a', name: 'Acme', slug: 'acme' },
  { id: 'g', name: 'Globex', slug: 'globex' },
  { id: 'i', name: 'Initech', slug: 'initech' },
];

describe('unsent changes of other workspaces (#716)', () => {
  afterEach(() => localStorage.clear());

  it('names the ones other than the open one that hold some', async () => {
    rememberWorkspaces({ userId: 'u', workspaces, canCreate: false });
    const count = vi.fn(async (only?: (database: { name: string; userId: string; workspaceId: string }) => boolean) =>
      ['a', 'g'].some((workspaceId) => only?.({ name: '', userId: 'u', workspaceId })) ? 2 : 0,
    );
    await expect(unsentElsewhere('a', count)).resolves.toEqual(['Globex']);
  });

  it('knows of none before a list was remembered', async () => {
    await expect(unsentElsewhere(null, async () => 1)).resolves.toEqual([]);
  });

  it('says where to go first, and nothing when there is nowhere', () => {
    expect(unsentElsewhereText([])).toBe('');
    expect(unsentElsewhereText(['Globex'])).toBe(
      'Some of it is in Globex: to keep it, open that workspace while online before signing out.',
    );
    expect(unsentElsewhereText(['Globex', 'Initech'])).toContain('Globex and Initech: to keep it, open those');
  });
});

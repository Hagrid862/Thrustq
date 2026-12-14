import { describe, expect, it } from 'vitest';
import { Query, selectPrefixHolder } from './query';
import { sidebarStore } from './sidebar-fixture';

describe('selectPrefixHolder', () => {
  const holder = (prefix: string) => selectPrefixHolder(new Query(sidebarStore()), prefix);

  it('names the project that has the prefix', () => {
    expect(holder('SEC')).toBe('Security');
    expect(holder('sec')).toBe('Security');
  });

  it('names the team for its Triage project, whose own name says nothing', () => {
    expect(holder('WEB')).toBe('Web');
    expect(holder('APP')).toBe('Apps');
  });

  it('counts archived projects: their prefix stays taken', () => {
    expect(holder('OLD')).toBe('Old');
  });

  it('is undefined for a free prefix', () => {
    expect(holder('NEW')).toBeUndefined();
  });
});

import { describe, expect, it } from 'vitest';
import { WEB } from '../local-db/testing';
import { issueStore } from './issue-fixture';
import { Query, selectProjectByPrefix, selectProjectIssueCount } from './query';
import { ANA, APPS, BEN, CAL, OLD, OPS, SECURITY, WEBSITE } from './sidebar-fixture';

// What a project's page reads (#189): the project of the address, and whether it has issues.

const store = issueStore();
const run = <T>(select: (query: Query) => T) => select(new Query(store));
const byPrefix = (prefix: string, userId: string) => run((query) => selectProjectByPrefix(query, prefix, userId))?.id;

describe('selectProjectByPrefix', () => {
  it('finds a visible project by its prefix, in any case', () => {
    expect(byPrefix('SEC', BEN)).toBe(SECURITY);
    expect(byPrefix('sec', BEN)).toBe(SECURITY);
  });

  it('finds nothing for a prefix that is not in the local copy', () => {
    expect(byPrefix('NOPE', BEN)).toBeUndefined();
  });

  it('is the same nothing for a private project the person is not in, so it does not leak', () => {
    expect(byPrefix('OPS', BEN)).toBeUndefined();
    expect(byPrefix('OPS', ANA)).toBe(OPS);
  });

  it('finds nothing for someone who is not a current member, or in the project’s team', () => {
    expect(byPrefix('SITE', CAL)).toBeUndefined();
    expect(byPrefix('APP', BEN)).toBeUndefined();
    expect(byPrefix('APP', ANA)).toBe(APPS);
  });

  it('keeps an archived project’s address working', () => {
    expect(byPrefix('OLD', BEN)).toBe(OLD);
  });
});

describe('selectProjectIssueCount', () => {
  it('counts issues in every status', () => {
    expect(run((query) => selectProjectIssueCount(query, WEB))).toBe(1);
    expect(run((query) => selectProjectIssueCount(query, SECURITY))).toBe(1);
  });

  it('is zero for a project with none', () => {
    expect(run((query) => selectProjectIssueCount(query, WEBSITE))).toBe(0);
  });
});

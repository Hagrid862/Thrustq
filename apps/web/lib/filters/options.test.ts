import { describe, expect, it } from 'vitest';
import { WEB } from '../local-db/testing';
import { CURRENT, cyclePagesStore } from '../store/cycle-pages-fixture';
import { Query } from '../store/query';
import { ANA, BEN, OPS, SECURITY, WEBSITE } from '../store/sidebar-fixture';
import { selectFilterOptions } from './options';

// #427: a cycle's filter panel offers the projects and people of the cycle's team, as the team's own page does.

describe('the filter panel’s options for a cycle', () => {
  it('lists the projects of the cycle’s team the person can see, and not other teams’', () => {
    const options = selectFilterOptions(new Query(cyclePagesStore()), { cycleId: CURRENT, viewerId: BEN }, BEN);
    expect(options.project.map((project) => project.value).sort()).toEqual([SECURITY, WEB, WEBSITE].sort());
  });

  it('offers an owner the private project too', () => {
    const options = selectFilterOptions(new Query(cyclePagesStore()), { cycleId: CURRENT, viewerId: ANA }, ANA);
    expect(options.project.map((project) => project.value)).toContain(OPS);
  });

  it('offers nothing for a cycle that is not in the copy', () => {
    const options = selectFilterOptions(new Query(cyclePagesStore()), { cycleId: 'gone', viewerId: BEN }, BEN);
    expect(options.project).toEqual([]);
    expect(options.assignee).toEqual([]);
  });
});

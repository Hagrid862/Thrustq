// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  addChart,
  DEFAULT_CHARTS,
  dashboardCharts,
  MAX_CHARTS,
  parseDashboard,
  removeChart,
  resetDashboard,
} from './dashboard';

const ana = { userId: 'ana', workspaceId: 'acme' };
const ben = { userId: 'ben', workspaceId: 'acme' };

beforeEach(() => window.localStorage.clear());

describe('the stored dashboard', () => {
  it('starts with the default charts, and keeps each person’s own', () => {
    expect(dashboardCharts(ana)).toEqual(DEFAULT_CHARTS);
    expect(addChart(ana, 'slice=project')).toBe('added');
    expect(addChart(ana, 'slice=project')).toBe('there');
    expect(dashboardCharts(ana)).toEqual([...DEFAULT_CHARTS, 'slice=project']);
    expect(dashboardCharts(ben)).toEqual(DEFAULT_CHARTS);
  });

  it('stays empty once emptied, until reset', () => {
    for (const chart of DEFAULT_CHARTS) removeChart(ana, chart);
    expect(dashboardCharts(ana)).toEqual([]);
    resetDashboard(ana);
    expect(dashboardCharts(ana)).toEqual(DEFAULT_CHARTS);
  });

  it('holds a limited number of charts', () => {
    for (let n = DEFAULT_CHARTS.length; n < MAX_CHARTS; n++) addChart(ana, `range=4w&n=${n}`);
    expect(addChart(ana, 'slice=team')).toBe('full');
  });

  it('says when the browser would not keep it', () => {
    const set = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('full');
    });
    expect(addChart(ana, 'slice=team')).toBe('failed');
    set.mockRestore();
  });

  it('reads anything else as the defaults', () => {
    expect(parseDashboard('{')).toEqual(DEFAULT_CHARTS);
    expect(parseDashboard('{"a":1}')).toEqual(DEFAULT_CHARTS);
    expect(parseDashboard('["a",1,"a"]')).toEqual(['a']);
  });
});

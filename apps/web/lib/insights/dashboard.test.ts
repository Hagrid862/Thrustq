// @vitest-environment jsdom
import { DASHBOARD_CHART_MAX_LENGTH, DASHBOARD_MAX_CHARTS } from '@thrustq/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_CHARTS,
  forgetLegacyDashboard,
  isDefaultCharts,
  legacyDashboard,
  legacyKey,
  parseDashboard,
  startingCharts,
} from './dashboard';

const ana = { userId: 'ana', workspaceId: 'acme' };
const ben = { userId: 'ben', workspaceId: 'acme' };

beforeEach(() => window.localStorage.clear());

describe('the list a browser kept before dashboards were synced', () => {
  it('is what its person starts from, until forgotten', () => {
    window.localStorage.setItem(legacyKey(ana), '["slice=project"]');
    expect(startingCharts(ana)).toEqual(['slice=project']);
    expect(startingCharts(ben)).toEqual(DEFAULT_CHARTS);
    forgetLegacyDashboard(ana);
    expect(legacyDashboard(ana)).toBeNull();
    expect(startingCharts(ana)).toEqual(DEFAULT_CHARTS);
  });

  it('keeps an emptied list empty', () => {
    window.localStorage.setItem(legacyKey(ana), '[]');
    expect(startingCharts(ana)).toEqual([]);
  });

  it('is nothing when the browser gives nothing', () => {
    const get = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(legacyDashboard(ana)).toBeNull();
    get.mockRestore();
  });

  it('takes only what a dashboard holds', () => {
    expect(parseDashboard('{')).toBeNull();
    expect(parseDashboard('{"a":1}')).toBeNull();
    expect(parseDashboard('["a",1,"a"]')).toEqual(['a']);
    expect(parseDashboard(JSON.stringify(['x'.repeat(DASHBOARD_CHART_MAX_LENGTH + 1), 'a']))).toEqual(['a']);
    const many = Array.from({ length: DASHBOARD_MAX_CHARTS + 3 }, (_, n) => `n=${n}`);
    expect(parseDashboard(JSON.stringify(many))).toHaveLength(DASHBOARD_MAX_CHARTS);
  });

  it('tells the usual charts apart', () => {
    expect(isDefaultCharts([...DEFAULT_CHARTS])).toBe(true);
    expect(isDefaultCharts(DEFAULT_CHARTS.slice(1))).toBe(false);
  });
});

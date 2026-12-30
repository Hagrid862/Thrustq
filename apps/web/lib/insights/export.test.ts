// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { parseCsv } from '../csv/csv';
import { type ChartResult, chartFilename, chartSvg, insightCsv } from './export';
import type { BarsResult, ScatterResult } from './select';

const bars: BarsResult = {
  kind: 'bars',
  unit: 'issues',
  rows: [
    { key: 'ben', name: '=Ben', value: 3, issues: 3, cells: [{ key: 'bug', name: 'Bug', value: 2, issues: 2 }] },
    { key: '', name: 'Unassigned', value: 1, issues: 1, cells: [] },
  ],
  segments: [{ key: 'bug', name: 'Bug' }],
  series: [{ key: 'bug', name: 'Bug', color: 'bg-label-blue', keys: ['bug'] }],
  issues: 4,
  total: 4,
  stats: null,
  notes: [],
  records: [],
};

const stats = { issues: 1, median: 1.234, average: 1.234, p75: 1.234 };
const scatter: ScatterResult = {
  kind: 'scatter',
  unit: 'days',
  points: [],
  drawn: [],
  kept: 'latest',
  from: '2026-12-01',
  to: '2026-12-20',
  series: [],
  issues: 1,
  stats,
  notes: [],
};
const dot = {
  id: 'a',
  date: '2026-12-05',
  value: 1.234,
  slices: [],
  segments: [],
  color: 'bg-label-blue',
  segment: null,
  segmentNames: [],
};
scatter.points = scatter.drawn = [dot];

const table = (result: ChartResult) =>
  parseCsv(insightCsv(result, 'Assignee', () => ({ key: 'WEB-1', title: 'Fix <the> "login"' })));

describe('a chart as CSV', () => {
  it('writes a line per bar, with a column per segment, and no cell a spreadsheet would run', () => {
    expect(table(bars)).toEqual([
      ['Assignee', 'Issues', 'Bug'],
      ["'=Ben", '3', '2'],
      ['Unassigned', '1', '0'],
    ]);
  });

  it('writes a line per dot, with the days as a number', () => {
    expect(table(scatter)).toEqual([
      ['Issue', 'Title', 'Date', 'Days', 'Segment'],
      ['WEB-1', 'Fix <the> "login"', '2026-12-05', '1.23', ''],
    ]);
  });

  it('names every segment of a dot, not the colour it is drawn in', () => {
    const many = { ...scatter, points: [{ ...dot, segment: 'Other', segmentNames: ['=Bug', 'Design'] }] };
    expect(table(many)?.[1]?.[4]).toBe("'=Bug, Design");
  });

  it('writes a line per day of a burn-up', () => {
    const burnup: ChartResult = {
      kind: 'burnup',
      issues: 1,
      today: '2026-12-02',
      days: [{ date: '2026-12-02', scope: 2, started: 1, completed: 0 }],
    };
    expect(table(burnup)).toEqual([
      ['Day', 'Scope', 'Started', 'Completed'],
      ['2026-12-02', '2', '1', '0'],
    ]);
  });
});

describe('a chart as a picture', () => {
  const draw = (result: ChartResult) =>
    chartSvg(result, 'Count <by> "assignee" & \u0007more', (name) => `var(${name})`);
  const parsed = (svg: string) => new DOMParser().parseFromString(svg, 'image/svg+xml');

  it('escapes names, so none reads as markup', () => {
    const { svg, height } = draw(bars);
    expect(svg).toContain('Count &lt;by&gt; &quot;assignee&quot; &amp; more');
    expect(svg).not.toContain('<by>');
    expect(height).toBeGreaterThan(60);
  });

  it('shortens a long name between characters, never inside one', () => {
    // The 29th UTF-16 unit is the first half of the rocket.
    const name = `${'x'.repeat(28)}🚀ab`;
    const { svg } = draw({ ...bars, rows: [{ key: 'ben', name, value: 1, issues: 1, cells: [] }] });
    expect(() => encodeURIComponent(svg)).not.toThrow();
    expect(svg).toContain(`${'x'.repeat(28)}🚀…`);
  });

  it('draws the bars, the columns, the burn-up and the dots', () => {
    expect(draw(bars).svg).toContain('Unassigned');
    expect(draw({ ...bars, kind: 'columns' }).svg).toContain('<rect');
    expect(draw(scatter).svg).toContain('<circle');
    const burnup: ChartResult = {
      kind: 'burnup',
      issues: 1,
      today: '2026-12-02',
      days: [{ date: '2026-12-02', scope: 2, started: 1, completed: 0 }],
    };
    expect(draw(burnup).svg).toContain('<polyline');
  });

  it('is well-formed XML', () => {
    expect(parsed(draw(bars).svg).querySelector('parsererror')).toBeNull();
    expect(parsed(draw(scatter).svg).querySelector('parsererror')).toBeNull();
  });

  it('names the file after the chart and the day', () => {
    expect(chartFilename('Cycle time by assignee, last 12 weeks', 'png', new Date(2026, 11, 24))).toBe(
      'cycle-time-by-assignee-last-12-weeks-2026-12-24.png',
    );
  });
});

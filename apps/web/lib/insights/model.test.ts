import { describe, expect, it } from 'vitest';
import { FILTER_PARAMS } from '../filters/model';
import { INSIGHT_PARAMS, insightTitle, parseInsight, writeInsight } from './model';

const parse = (search: string) => parseInsight(new URLSearchParams(search));

describe('the address of a chart', () => {
  it('reads the plain page as the count by status', () => {
    expect(parse('')).toEqual({
      measure: 'count',
      slice: 'status',
      segment: null,
      range: 'all',
      status: 'in_progress',
      scatter: false,
    });
    expect(writeInsight('', parse('')).toString()).toBe('');
  });

  it('gives what happens over time the last twelve weeks', () => {
    expect(parse('measure=cycle_time').range).toBe('12w');
  });

  it('keeps what it does not own, and drops what does not apply', () => {
    const written = writeInsight('status=todo&slice=label', {
      measure: 'burnup',
      slice: 'project',
      segment: 'team',
      range: '6m',
      status: 'todo',
      scatter: true,
    });
    expect(written.toString()).toBe('status=todo&measure=burnup&range=6m');
  });

  it('reads an unknown value as the default, and a segment equal to the slice as none', () => {
    expect(parse('measure=nope&slice=nope&segment=nope&range=nope')).toEqual(parse(''));
    expect(parse('slice=project&segment=project').segment).toBe(null);
  });

  it('shares no parameter with the filters', () => {
    expect(INSIGHT_PARAMS.filter((name) => FILTER_PARAMS.includes(name))).toEqual([]);
  });

  it('reads the status of time in status, and the scatter plot only of a measure in days', () => {
    expect(parse('measure=status_time&in=in_review&chart=scatter')).toMatchObject({
      status: 'in_review',
      scatter: true,
    });
    // A closed status has no time worth showing, and a count has no dots.
    expect(parse('measure=status_time&in=done').status).toBe('in_progress');
    expect(parse('chart=scatter').scatter).toBe(false);
    // With a scatter plot there is no slice to be equal to.
    expect(parse('measure=lead_time&chart=scatter&segment=status').segment).toBe('status');
    expect(writeInsight('', parse('measure=age&chart=scatter&slice=team')).toString()).toBe(
      'measure=age&chart=scatter',
    );
    expect(insightTitle(parse('measure=cycle_time&chart=scatter&segment=team'))).toBe(
      'Cycle time by team, scatter plot, last 12 weeks',
    );
    expect(insightTitle(parse('measure=status_time&in=todo&range=all'))).toBe('Time in Todo by status');
  });

  it('names a chart', () => {
    expect(insightTitle(parse(''))).toBe('Issue count by status');
    expect(insightTitle(parse('measure=cycle_time&slice=assignee&segment=priority'))).toBe(
      'Cycle time by assignee and priority, last 12 weeks',
    );
    expect(insightTitle(parse('measure=throughput'))).toBe('Throughput by time, last 12 weeks');
    expect(insightTitle(parse('measure=burnup&range=all'))).toBe('Burn-up');
  });
});

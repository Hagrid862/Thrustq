import { describe, expect, it } from 'vitest';
import { FILTER_PARAMS } from '../filters/model';
import { INSIGHT_PARAMS, insightTitle, parseInsight, writeInsight } from './model';

const parse = (search: string) => parseInsight(new URLSearchParams(search));

describe('the address of a chart', () => {
  it('reads the plain page as the count by status', () => {
    expect(parse('')).toEqual({ measure: 'count', slice: 'status', segment: null, range: 'all' });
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

  it('names a chart', () => {
    expect(insightTitle(parse(''))).toBe('Issue count by status');
    expect(insightTitle(parse('measure=cycle_time&slice=assignee&segment=priority'))).toBe(
      'Cycle time by assignee and priority, last 12 weeks',
    );
    expect(insightTitle(parse('measure=throughput'))).toBe('Throughput by time, last 12 weeks');
    expect(insightTitle(parse('measure=burnup&range=all'))).toBe('Burn-up');
  });
});

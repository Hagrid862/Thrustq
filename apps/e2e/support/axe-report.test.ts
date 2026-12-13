import { describe, expect, it } from 'vitest';
import { describeViolation, failingViolations, type Violation } from './axe-report';

function violation(id: string, impact: Violation['impact']): Violation {
  return {
    id,
    impact,
    help: `Help for ${id}`,
    helpUrl: `https://dequeuniversity.com/rules/axe/${id}`,
    description: '',
    tags: [],
    nodes: [
      {
        html: '<button></button>',
        target: ['main', 'button'],
        impact,
        any: [],
        all: [],
        none: [],
        failureSummary: 'Fix any of the following:\n  Element has no text',
      },
    ],
  };
}

describe('failingViolations', () => {
  it('keeps serious and critical findings and drops minor, moderate and unrated ones', () => {
    const violations = [
      violation('a', 'minor'),
      violation('b', 'moderate'),
      violation('c', 'serious'),
      violation('d', 'critical'),
      violation('e', null),
    ];
    expect(failingViolations({ violations }).map((v) => v.id)).toEqual(['c', 'd']);
  });

  it('is empty when axe found nothing', () => {
    expect(failingViolations({ violations: [] })).toEqual([]);
  });
});

describe('describeViolation', () => {
  it('names the rule, impact, screen and theme, the element and the help page', () => {
    const text = describeViolation('Issue list', 'dark', violation('button-name', 'critical'));
    expect(text).toContain('[critical] button-name on "Issue list" (dark): Help for button-name');
    expect(text).toContain('main button');
    expect(text).toContain('Element has no text');
    expect(text).toContain('https://dequeuniversity.com/rules/axe/button-name');
  });
});

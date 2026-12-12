import { describe, expect, it } from 'vitest';
import { dragAnnouncements } from './board-drag';

const card = { issueId: 'i1', key: 'WEB-42', status: 'todo' };

/** Calls an announcement with the little of the library's event it reads: the card, what it is over, canceled. */
function say(
  name: 'dragstart' | 'dragover' | 'dragend',
  {
    source = { data: card },
    target = null,
    canceled = false,
  }: { source?: unknown; target?: unknown; canceled?: boolean },
): string | undefined {
  const announce = dragAnnouncements[name] as unknown as (event: unknown, manager: unknown) => string | undefined;
  return announce({ operation: { source, target: target ? { data: target } : null }, canceled }, undefined);
}

describe('drag announcements (accessibility.md, Board)', () => {
  it('says what was picked up', () => {
    expect(say('dragstart', {})).toBe('Picked up WEB-42.');
  });

  it('says which status the card is over, and when it is over none', () => {
    expect(say('dragover', { target: { status: 'in_review' } })).toBe('Over In Review.');
    expect(say('dragover', {})).toBe('Not over a status.');
  });

  it('says where the card went when the status changed', () => {
    expect(say('dragend', { target: { status: 'in_review' } })).toBe('Moved WEB-42 to In Review.');
  });

  it('says it stayed when dropped on its own status or outside', () => {
    expect(say('dragend', { target: { status: 'todo' } })).toBe('WEB-42 stays in Todo.');
    expect(say('dragend', {})).toBe('WEB-42 stays in Todo.');
  });

  it('says a canceled move did not happen, even over another status', () => {
    expect(say('dragend', { target: { status: 'done' }, canceled: true })).toBe('Move canceled. WEB-42 stays in Todo.');
  });

  it('says nothing for something that is not a card', () => {
    expect(say('dragstart', { source: { data: {} } })).toBeUndefined();
    expect(say('dragend', { source: { data: {} } })).toBeUndefined();
  });
});

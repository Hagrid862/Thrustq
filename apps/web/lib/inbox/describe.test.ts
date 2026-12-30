import { describe, expect, it } from 'vitest';
import { inboxTime, notificationPhrase, notificationWhat } from './describe';

describe('notificationWhat', () => {
  it('says what happened for each type', () => {
    expect(notificationWhat({ type: 'commented', data: {} })).toBe('commented');
    expect(notificationWhat({ type: 'assigned', data: {} })).toBe('assigned you');
    expect(notificationWhat({ type: 'mentioned', data: {} })).toBe('mentioned you');
  });

  it('names the new status of a status change', () => {
    expect(notificationWhat({ type: 'status_changed', data: { from: 'todo', to: 'in_review' } })).toBe(
      'Status: In Review',
    );
  });

  it('says what a triage or SLA notice is about (#708)', () => {
    expect(notificationWhat({ type: 'reminder', data: { snooze: true } })).toBe('Back in triage');
    expect(notificationWhat({ type: 'due_soon', data: { sla: 'at_risk' } })).toBe('SLA at risk');
    expect(notificationWhat({ type: 'due_soon', data: { sla: 'breached' } })).toBe('SLA breached');
    expect(notificationWhat({ type: 'reminder', data: {} })).toBe('Reminder');
  });

  it('says how a pull request went, and does not fail on a result it does not know', () => {
    const data = { result: 'merged', number: 12, repository: 'acme/app', title: 'Fix the login' };
    expect(notificationWhat({ type: 'pull_request', data })).toBe('Pull request #12 merged');
    expect(notificationWhat({ type: 'pull_request', data: { ...data, result: 'checks_failed' } })).toBe(
      'Pull request #12 failed its checks',
    );
    expect(notificationWhat({ type: 'pull_request', data: { ...data, result: 'queued' } })).toBe(
      'Pull request updated',
    );
  });

  it('does not fail on a status change whose data it does not know', () => {
    expect(notificationWhat({ type: 'status_changed', data: {} })).toBe('Status changed');
    expect(notificationWhat({ type: 'status_changed', data: { to: 'paused' } })).toBe('Status changed');
  });
});

describe('notificationPhrase', () => {
  it('reads as a sentence, with a comma before a status', () => {
    expect(notificationPhrase('Ada', { type: 'commented', data: {} })).toBe('Ada commented');
    expect(notificationPhrase('Ada', { type: 'status_changed', data: { to: 'done' } })).toBe('Ada, Status: Done');
  });
});

describe('inboxTime', () => {
  const now = new Date('2026-12-15T12:00:00.000Z');
  const ago = (ms: number) => new Date(now.getTime() - ms).toISOString();
  const MINUTE = 60_000;

  it('is "now", minutes, hours and days, then the date', () => {
    expect(inboxTime(ago(20_000), now)).toBe('now');
    expect(inboxTime(ago(5 * MINUTE), now)).toBe('5m');
    expect(inboxTime(ago(59 * MINUTE), now)).toBe('59m');
    expect(inboxTime(ago(60 * MINUTE), now)).toBe('1h');
    expect(inboxTime(ago(23 * 60 * MINUTE), now)).toBe('23h');
    expect(inboxTime(ago(24 * 60 * MINUTE), now)).toBe('1d');
    expect(inboxTime(ago(6 * 24 * 60 * MINUTE), now)).toBe('6d');
    expect(inboxTime('2026-12-01T09:00:00.000Z', now)).toBe('Dec 1');
  });

  it('is "now" for a time slightly ahead of this clock', () => {
    expect(inboxTime(ago(-5_000), now)).toBe('now');
  });
});

import { describe, expect, it } from 'vitest';
import {
  defaultNotificationPreference,
  notificationPreferenceOf,
  notificationTypeSchema,
  pullRequestPhrase,
  pullRequestResultSchema,
  typesWithInAppOff,
} from './notification.js';

describe('notification preferences', () => {
  it('default to P11: in-app on for every type, email on for assigned and mentioned only', () => {
    expect(notificationTypeSchema.options.map((type) => [type, defaultNotificationPreference(type)])).toEqual([
      ['assigned', { in_app: true, email: true }],
      ['mentioned', { in_app: true, email: true }],
      ['commented', { in_app: true, email: false }],
      ['status_changed', { in_app: true, email: false }],
      ['reacted', { in_app: true, email: false }],
      ['reminder', { in_app: true, email: false }],
      ['due_soon', { in_app: true, email: false }],
      ['initiative_updated', { in_app: true, email: false }],
      ['pull_request', { in_app: true, email: false }],
    ]);
  });

  it('take a switch from the row and the other from the defaults', () => {
    expect(notificationPreferenceOf('commented', undefined)).toEqual({ in_app: true, email: false });
    expect(notificationPreferenceOf('commented', { email: true })).toEqual({ in_app: true, email: true });
    expect(notificationPreferenceOf('assigned', { in_app: false, email: false })).toEqual({
      in_app: false,
      email: false,
    });
  });
});

describe('pull request results', () => {
  it('say what happened to which one', () => {
    expect(pullRequestResultSchema.options.map((result) => pullRequestPhrase({ result, number: 12 }))).toEqual([
      'Pull request #12 merged',
      'Pull request #12 closed without merging',
      'Pull request #12 approved',
      'Pull request #12 needs changes',
      'Pull request #12 failed its checks',
    ]);
  });
});

describe('typesWithInAppOff', () => {
  it('is empty for a person who set nothing: in-app is on for every type', () => {
    expect(typesWithInAppOff([])).toEqual([]);
  });

  it('lists the types whose row has in-app off, whatever the email switch says, in the order of the types', () => {
    expect(
      typesWithInAppOff([
        { type: 'status_changed', in_app: false },
        { type: 'assigned', in_app: false },
        { type: 'commented', in_app: true },
      ]),
    ).toEqual(['assigned', 'status_changed']);
  });

  it('lets a later row of the same type win, so a switch turned back on is not listed', () => {
    expect(
      typesWithInAppOff([
        { type: 'mentioned', in_app: false },
        { type: 'mentioned', in_app: true },
      ]),
    ).toEqual([]);
  });
});

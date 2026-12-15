import { describe, expect, it } from 'vitest';
import { defaultNotificationPreference, notificationPreferenceOf, notificationTypeSchema } from './notification.js';

describe('notification preferences', () => {
  it('default to P11: in-app on for every type, email on for assigned and mentioned only', () => {
    expect(notificationTypeSchema.options.map((type) => [type, defaultNotificationPreference(type)])).toEqual([
      ['assigned', { in_app: true, email: true }],
      ['mentioned', { in_app: true, email: true }],
      ['commented', { in_app: true, email: false }],
      ['status_changed', { in_app: true, email: false }],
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

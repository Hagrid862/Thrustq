import { WEBHOOK_URL_MAX_LENGTH } from '@thrustq/shared';

/**
 * Why `value` can't be the address of a webhook, or null when it can (#440, P13): at most 2,048 characters, and `https`
 * in production. Outside production `http://localhost` is allowed as well, for a receiver on the developer's machine.
 *
 * This is the save-time rule only. Whether the address is public is the delivery's check, on the resolved address at
 * every attempt (#443): a name that points at a private address is accepted here and refused there.
 */
export function webhookUrlProblem(value: string, production: boolean): string | null {
  if (value.length > WEBHOOK_URL_MAX_LENGTH) return `Must be at most ${WEBHOOK_URL_MAX_LENGTH} characters`;
  const url = URL.parse(value);
  if (!url) return 'Must be an absolute URL';
  if (url.protocol === 'https:') return null;
  if (!production && url.protocol === 'http:' && url.hostname === 'localhost') return null;
  return production ? 'Must start with https://' : 'Must start with https://, or http://localhost in development';
}

import { WEBHOOK_URL_MAX_LENGTH } from '@thrustq/shared';

/**
 * Why `value` can't be the address of a webhook, or null when it can (#440, P13): at most 2,048 characters, and `https`
 * in production, and no username or password. Outside production `http://localhost` is allowed as well, for a receiver on the developer's machine.
 *
 * This is the save-time rule only. Whether the address is public is the delivery's check, on the resolved address at
 * every attempt (#443): a name that points at a private address is accepted here and refused there.
 */
export function webhookUrlProblem(value: string, production: boolean): string | null {
  if (value.length > WEBHOOK_URL_MAX_LENGTH) return `Must be at most ${WEBHOOK_URL_MAX_LENGTH} characters`;
  // Spaces, control characters and backslashes parse leniently but read differently in other parsers: refuse them, so
  // the stored string is what `fetch` and the SSRF check will both read the same way.
  if (hasLenientCharacter(value)) return 'Must not contain spaces, control characters or backslashes';
  const url = URL.parse(value);
  if (!url) return 'Must be an absolute URL';
  // The delivery refuses an address with a user or a password (#443), so refuse it here, where it can be fixed (#527).
  if (url.username || url.password) return 'Must not contain a username or a password';
  if (url.protocol === 'https:') return null;
  if (!production && url.protocol === 'http:' && url.hostname === 'localhost') return null;
  return production ? 'Must start with https://' : 'Must start with https://, or http://localhost in development';
}

function hasLenientCharacter(value: string): boolean {
  for (const character of value) {
    const code = character.codePointAt(0) ?? 0;
    if (code <= 0x20 || code === 0x7f || character === '\\' || /\s/.test(character)) return true;
  }
  return false;
}

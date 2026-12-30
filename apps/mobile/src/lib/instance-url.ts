/** Hosts that may be reached over plain http: this machine and private networks, where a self-hosted instance sits. */
const PRIVATE_HOST =
  /^(localhost|127(\.\d{1,3}){3}|10(\.\d{1,3}){3}|192\.168(\.\d{1,3}){2}|172\.(1[6-9]|2\d|3[01])(\.\d{1,3}){2}|\[::1\]|[a-z0-9-]+\.local)$/;

/** Scheme, host and port. Parsed by hand: React Native's own `URL` does not answer `hostname`. */
const URL_PARTS = /^([a-z][a-z0-9+.-]*):\/\/([^/?#]*)/i;
const AUTHORITY = /^(\[[0-9a-f:.]+\]|[a-z0-9._-]+)(?::(\d{1,5}))?$/;

export type InstanceUrl = { ok: true; url: string } | { ok: false; error: string };

/**
 * The origin of the instance a person typed: `tasks.example.com`, `https://tasks.example.com/sign-in` and
 * `http://localhost:3000/` are all accepted. Without a scheme it is https, or http for a private host.
 */
export function parseInstanceUrl(input: string): InstanceUrl {
  const typed = input.trim();
  if (!typed) return { ok: false, error: 'Enter the address of your Thrustq instance.' };
  if (/\s/.test(typed)) return { ok: false, error: 'An address has no spaces.' };
  const hasScheme = typed.includes('://');
  const [, scheme = '', authority = ''] = (hasScheme ? typed : `https://${typed}`).match(URL_PARTS) ?? [];
  const protocol = scheme.toLowerCase();
  if (protocol !== 'https' && protocol !== 'http') return { ok: false, error: 'Use an https:// address.' };
  if (authority.includes('@')) return { ok: false, error: 'Leave the user name and password out of the address.' };
  const [, host, port] = authority.toLowerCase().match(AUTHORITY) ?? [];
  if (!host || (port !== undefined && (Number(port) < 1 || Number(port) > 65535))) {
    return { ok: false, error: 'That is not an address.' };
  }
  const local = PRIVATE_HOST.test(host);
  const secure = hasScheme ? protocol === 'https' : !local;
  if (!secure && !local) {
    return { ok: false, error: 'Use https. Plain http is only for an instance on your own network.' };
  }
  const standard = secure ? '443' : '80';
  return { ok: true, url: `${secure ? 'https' : 'http'}://${host}${port && port !== standard ? `:${port}` : ''}` };
}

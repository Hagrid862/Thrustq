/** `?a=1&b=x%20y`, without the keys that have no value; empty when none has one. */
export function queryString(query: Record<string, string | number | undefined | null>): string {
  const pairs = Object.entries(query)
    .filter(([, value]) => value !== undefined && value !== null && value !== '')
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`);
  return pairs.length ? `?${pairs.join('&')}` : '';
}

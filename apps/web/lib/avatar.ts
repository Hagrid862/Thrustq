export const avatarColors = [
  '01',
  '02',
  '03',
  '04',
  '05',
  '06',
  '07',
  '08',
  '09',
  '10',
  '11',
  '12',
  '13',
  '14',
  '15',
  '16',
] as const;

/** Figma `avatar` `Color`: the `avatar/01`…`avatar/16` swatches. */
export type AvatarColor = (typeof avatarColors)[number];

/**
 * `avatar/(hash(user id) mod 16 + 1)` (tokens.md, Avatar palette). The hash is 32-bit FNV-1a over the
 * UTF-8 bytes: a person keeps their color on every screen and device, so don't change it. A native
 * client has to use the same one.
 */
export function avatarColor(userId: string): AvatarColor {
  let hash = 0x811c9dc5;
  for (const byte of new TextEncoder().encode(userId)) hash = Math.imul(hash ^ byte, 0x01000193) >>> 0;
  return avatarColors[hash % avatarColors.length] as AvatarColor;
}

/** The first letter of the first and of the last word: "Ana Kowalska" is "AK", "Ana" is "A". */
export function initials(name: string): string {
  const words = name.trim().split(/\s+/);
  const picked = words.length > 1 ? [words[0], words.at(-1)] : words;
  return picked
    .map((word) => Array.from(word ?? '')[0] ?? '')
    .join('')
    .toUpperCase();
}

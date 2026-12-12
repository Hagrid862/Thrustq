/** Letters that have no decomposition into a base letter and a mark, so `normalize('NFD')` leaves them alone. */
const standalone: Record<string, string> = { ł: 'l', ø: 'o', đ: 'd' };

/**
 * Lower case without accents, for matching what someone typed against names: "ana" finds "Ána", "lodz" finds "Łódź".
 * Strips combining marks only (`\p{Mn}`): `\p{Diacritic}` would also strip a typed `^` or `` ` ``, which fold to nothing
 * and then match everything.
 */
export function fold(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{Mn}/gu, '')
    .toLocaleLowerCase()
    .replace(/[łøđ]/g, (letter) => standalone[letter] ?? letter);
}

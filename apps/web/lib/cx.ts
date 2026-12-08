/** Joins class names and drops the empty ones: `cx('a', on && 'b')`. */
export function cx(...classes: (string | false | null | undefined)[]) {
  return classes.filter(Boolean).join(' ');
}

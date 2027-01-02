import { Text, type TextSize } from '@lurtia/lurt-native';
import type { ReactNode } from 'react';

export interface Range {
  readonly start: number;
  readonly end: number;
}

/** `text` with the words a search found in it in bold. Put it inside a `Text` of the same `size`. */
export function highlighted(text: string, ranges: readonly Range[] | undefined, size: TextSize): ReactNode {
  if (!ranges?.length) return text;
  const parts: ReactNode[] = [];
  let at = 0;
  for (const { start, end } of ranges) {
    if (start > at) parts.push(text.slice(at, start));
    parts.push(
      <Text key={start} size={size} weight="semibold">
        {text.slice(start, end)}
      </Text>,
    );
    at = end;
  }
  parts.push(text.slice(at));
  return parts;
}

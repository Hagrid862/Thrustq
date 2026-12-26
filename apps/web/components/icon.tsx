import type { IconProps, Icon as TablerIcon } from '@tabler/icons-react';

/** 16 is the default, 14 is for chips and status in rows, 20 for large buttons and empty states, 12 for a chip's check. */
export type IconSize = 12 | 14 | 16 | 20;

// Size, stroke and color are the rules this component exists for, so callers can't set them.
type Props = Omit<IconProps, 'size' | 'stroke' | 'strokeWidth' | 'color' | 'ref'> & {
  as: TablerIcon;
  size?: IconSize;
};

/**
 * The one way to draw a Tabler icon (docs/design/icons.md).
 * The color is `currentColor`, so it follows the parent's text token.
 * Decorative by default: put the accessible name on the button or link, not on the icon.
 */
export function Icon({ as: Glyph, size = 16, ...rest }: Props) {
  // 1.5 px on screen at every size. Tabler scales the stroke with its 24 px grid.
  return <Glyph aria-hidden focusable="false" {...rest} size={size} stroke={(1.5 * 24) / size} />;
}

/** Where the caret of a `textarea` is, relative to the top left corner of the field's border box. */
export type CaretCoordinates = { top: number; left: number; height: number };

/** The styles that decide where a character falls; the mirror copies them. */
const mirrored = [
  'boxSizing',
  'width',
  'borderTopWidth',
  'borderRightWidth',
  'borderBottomWidth',
  'borderLeftWidth',
  'borderStyle',
  'paddingTop',
  'paddingRight',
  'paddingBottom',
  'paddingLeft',
  'fontFamily',
  'fontSize',
  'fontStyle',
  'fontVariant',
  'fontWeight',
  'fontStretch',
  'lineHeight',
  'letterSpacing',
  'wordSpacing',
  'textIndent',
  'textTransform',
  'tabSize',
  'whiteSpace',
  'wordBreak',
  'overflowWrap',
] as const;

/**
 * The position of the character at `offset` in `field`, measured on an invisible copy of the field (the same width,
 * font and padding) holding the text up to `offset`. It is for placing a popup at the caret; where layout is missing
 * (a test) every number is 0.
 */
export function caretCoordinates(field: HTMLTextAreaElement, offset: number): CaretCoordinates {
  const style = getComputedStyle(field);
  const mirror = document.createElement('div');
  mirror.setAttribute('aria-hidden', 'true');
  for (const name of mirrored) mirror.style[name] = style[name];
  mirror.style.position = 'absolute';
  mirror.style.visibility = 'hidden';
  mirror.style.top = '0';
  mirror.style.left = '-9999px';
  mirror.style.height = 'auto';
  mirror.style.overflow = 'hidden';
  mirror.style.whiteSpace = 'pre-wrap';
  mirror.style.overflowWrap = 'break-word';
  mirror.textContent = field.value.slice(0, offset);
  const marker = document.createElement('span');
  // A character to measure; without one an empty line has no height.
  marker.textContent = field.value.slice(offset, offset + 1) || '.';
  mirror.append(marker);
  document.body.append(mirror);
  const lineHeight = Number.parseFloat(style.lineHeight);
  const coordinates = {
    top: marker.offsetTop + Number.parseFloat(style.borderTopWidth) - field.scrollTop,
    left: marker.offsetLeft + Number.parseFloat(style.borderLeftWidth) - field.scrollLeft,
    height: marker.offsetHeight || (Number.isFinite(lineHeight) ? lineHeight : 0),
  };
  mirror.remove();
  return coordinates;
}

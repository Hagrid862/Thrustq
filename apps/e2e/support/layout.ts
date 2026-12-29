import type { Locator } from '@playwright/test';

/** How many pixels `line`, above `next` on the page, reaches down into it. */
export async function overlap(line: Locator, next: Locator): Promise<number> {
  const [above, below] = await Promise.all([line.boundingBox(), next.boundingBox()]);
  if (!above || !below) throw new Error('Nothing to measure');
  return Math.max(0, above.y + above.height - below.y);
}

/** The line at a field without the one that is fading out at the field before it, which is `inert` until it is gone. */
export function lineAtRest(line: Locator): Locator {
  return line.and(line.page().locator(':not([inert])'));
}

/** How tall the page around `element` is inside whatever scrolls it. */
export function scrolledHeight(element: Locator): Promise<number | undefined> {
  return element.evaluate((node) => {
    let box = node.parentElement;
    while (box && getComputedStyle(box).overflowY !== 'auto') box = box.parentElement;
    return box?.scrollHeight;
  });
}

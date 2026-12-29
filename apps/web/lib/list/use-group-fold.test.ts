import { describe, expect, it } from 'vitest';
import { slideOut } from './use-group-fold';

const clips = (frames: Keyframe[]) => frames.map((frame) => [frame.offset, frame.clipPath]);

describe('slideOut', () => {
  it('starts the row that far up, all of it above the edge and clipped', () => {
    const [first] = slideOut(0, 40, 80);
    expect(first).toMatchObject({ offset: 0, transform: 'translateY(-80px)', clipPath: 'inset(40px 0px 0px 0px)' });
  });

  it('ends the row where it is, with nothing clipped', () => {
    const last = slideOut(40, 40, 80).at(-1);
    expect(last).toMatchObject({ offset: 1, transform: 'translateY(0px)', clipPath: 'inset(0px 0px 0px 0px)' });
  });

  it('turns where the bottom and then the top of the row pass the edge', () => {
    // The second of two rows: its bottom is out from the start, its top is out half way.
    expect(clips(slideOut(40, 40, 80))).toEqual([
      [0, 'inset(40px 0px 0px 0px)'],
      [0.5, 'inset(0px 0px 0px 0px)'],
      [1, 'inset(0px 0px 0px 0px)'],
    ]);
    // The first: its bottom shows half way, its top only at the end.
    expect(clips(slideOut(0, 40, 80))).toEqual([
      [0, 'inset(40px 0px 0px 0px)'],
      [0.5, 'inset(40px 0px 0px 0px)'],
      [1, 'inset(0px 0px 0px 0px)'],
    ]);
  });
});

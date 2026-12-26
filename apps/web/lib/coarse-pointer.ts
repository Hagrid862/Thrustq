/**
 * A finger, not a mouse. A field that takes the focus by itself would then open the keyboard over half of a sheet that
 * has only just appeared, so a form dialog leaves it to the person (accessibility.md, "Dialog").
 */
export const coarsePointer = (): boolean =>
  typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches === true;

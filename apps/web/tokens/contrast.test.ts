// The contrast pairs of docs/design/accessibility.md, checked in both modes (WCAG 2.x).
import { describe, expect, it } from 'vitest';
import dark from './dark.json';
import light from './light.json';
import { listTokens } from './list';

const text = 4.5;
const nonText = 3;

const modes = {
  dark: new Map(listTokens(dark).map((token) => [token.figmaName, token.value])),
  light: new Map(listTokens(light).map((token) => [token.figmaName, token.value])),
};
type Mode = keyof typeof modes;

function luminance(mode: Mode, name: string): number {
  const hex = modes[mode].get(name);
  if (!hex || !/^#[0-9A-F]{6}$/i.test(hex)) throw new Error(`${name} is not an opaque ${mode} color`);
  const [r = 0, g = 0, b = 0] = [1, 3, 5].map((start) => {
    const channel = Number.parseInt(hex.slice(start, start + 2), 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(mode: Mode, foreground: string, background: string): number {
  const [high = 0, low = 0] = [luminance(mode, foreground), luminance(mode, background)].toSorted((a, b) => b - a);
  return (high + 0.05) / (low + 0.05);
}

const names = (group: string, list: string) => list.split(' ').map((name) => `${group}/${name}`);

const surfaces = names('surface', 'bg panel raised overlay hover selected marked group-header');
const bodyText = [...names('text', 'primary secondary tertiary'), 'accent/text'];
const icons = [
  ...names('status', 'backlog todo in-progress in-review done canceled'),
  'priority/urgent',
  ...names('label', 'red blue purple orange green'),
];
const avatars = Array.from({ length: 16 }, (_, index) => `avatar/${String(index + 1).padStart(2, '0')}`);

type Group = [rule: string, minimum: number, foregrounds: string[], backgrounds: string[]];

const groups: Group[] = [
  ['text on all eight surfaces', text, bodyText, surfaces],
  ['icons, dots and focus ring', nonText, [...icons, 'accent/focus'], names('surface', 'panel selected marked bg')],
  ['input edge', nonText, ['border/input'], names('surface', 'panel raised overlay bg')],
  // Buttons, filter chips, segmented control.
  ['pressed button text', text, ['text/primary', 'text/secondary'], ['surface/overlay-pressed']],
  ['hovered chip and group header', text, bodyText, ['surface/chip-hover']],
  ['hovered chip, header and card icons', nonText, [...icons, 'accent/focus'], ['surface/chip-hover']],
  ['selected segment label', text, ['text/primary'], ['surface/segment-selected']],
  ['badge and keycap in a hovered sidebar row', text, ['text/secondary', 'accent/text'], ['surface/segment-selected']],
  ['inset ring on a segment', nonText, ['accent/focus'], ['surface/segment-selected']],
  ['primary button', text, ['accent/on-button'], names('accent', 'button button-hover button-pressed')],
  ['danger button', text, ['danger/on-button'], names('danger', 'button button-hover button-pressed')],
  // Inputs, pickers, menus, command menu, feedback.
  [
    'error and destructive text',
    text,
    ['danger/text'],
    names('surface', 'bg panel raised overlay hover overlay-hover overlay-pressed'),
  ],
  [
    'item text and check',
    text,
    ['text/primary', 'text/secondary', 'accent/text'],
    names('surface', 'overlay overlay-hover overlay-pressed'),
  ],
  ['hints and group labels in overlays', text, ['text/tertiary'], names('surface', 'overlay overlay-hover')],
  ['icons in overlays', nonText, icons, names('surface', 'overlay overlay-hover overlay-pressed')],
  ['ring and active outline in overlays', nonText, ['accent/focus'], names('surface', 'overlay overlay-hover')],
  ['pressed step chip', text, ['text/primary'], ['border/strong']],
  // Board and issue view.
  ['icons on cards and hovered rows', nonText, [...icons, 'accent/focus'], names('surface', 'raised hover')],
  // Auth, issue list.
  ['brand mark on the page', nonText, ['accent/button'], ['surface/bg']],
  ['avatar initials', text, ['avatar/text'], avatars],
];

/** A translucent token laid over an opaque surface, as the browser paints it. */
function over(mode: Mode, tint: string, surface: string): string {
  const [r = 0, g = 0, b = 0, alpha = 0] = (modes[mode].get(tint)?.match(/[\d.]+/g) ?? []).map(Number);
  const under = modes[mode].get(surface) ?? '';
  return `#${[r, g, b]
    .map((channel, index) => {
      const base = Number.parseInt(under.slice(1 + index * 2, 3 + index * 2), 16);
      return Math.round(base + (channel - base) * (alpha / 100))
        .toString(16)
        .padStart(2, '0');
    })
    .join('')}`;
}

describe.each(Object.keys(modes) as Mode[])('%s text on the see-through chip', (mode) => {
  it.each(names('surface', 'bg panel raised overlay selected marked overlay-hover'))(
    'over %s: at least 4.5:1',
    (surface) => {
      const chip = over(mode, 'surface/chip', surface);
      modes[mode].set('composite', chip);
      for (const foreground of ['text/primary', 'text/secondary', 'accent/text']) {
        expect({ foreground, ratio: contrast(mode, foreground, 'composite') >= text }).toEqual({
          foreground,
          ratio: true,
        });
      }
    },
  );
});

describe.each(Object.keys(modes) as Mode[])('%s text in a field', (mode) => {
  // Fields lie on a page's surfaces, in dialogs and in popovers. The hint inside is `text/tertiary`.
  it.each(names('surface', 'bg panel raised overlay'))('over %s: at least 4.5:1', (surface) => {
    modes[mode].set('composite', over(mode, 'surface/field', surface));
    for (const foreground of ['text/primary', 'text/secondary', 'text/tertiary', 'danger/text']) {
      expect({ foreground, ratio: contrast(mode, foreground, 'composite') >= text }).toEqual({
        foreground,
        ratio: true,
      });
    }
  });
});

describe.each(Object.keys(modes) as Mode[])('%s text on a hovered chip button', (mode) => {
  // Filter chips and reactions lie on a page's surfaces, display chips in a popover or a sheet.
  it.each(names('surface', 'bg panel raised overlay'))('over %s: at least 4.5:1', (surface) => {
    modes[mode].set('composite', over(mode, 'surface/chip-button-hover', surface));
    // What a chip button writes: no accent text, and the filter's operator goes secondary on hover.
    for (const foreground of ['text/primary', 'text/secondary']) {
      expect({ foreground, ratio: contrast(mode, foreground, 'composite') >= text }).toEqual({
        foreground,
        ratio: true,
      });
    }
  });
});

describe.each(Object.keys(modes) as Mode[])('%s contrast', (mode) => {
  it.each(groups)('%s: at least %s:1', (_, minimum, foregrounds, backgrounds) => {
    const failures = foregrounds.flatMap((foreground) =>
      backgrounds
        .map((background) => ({ foreground, background, ratio: contrast(mode, foreground, background) }))
        .filter(({ ratio }) => ratio < minimum),
    );
    expect(failures).toEqual([]);
  });
});

// The tightest numbers the docs quote. A changed color value shows up here even when it still passes.
describe('documented ratios', () => {
  it.each<[Mode, string, string, number]>([
    ['dark', 'text/tertiary', 'surface/selected', 4.85],
    ['light', 'text/tertiary', 'surface/selected', 4.53],
    ['light', 'accent/text', 'surface/selected', 5.23],
    ['light', 'label/green', 'surface/selected', 3.08],
    ['light', 'status/in-progress', 'surface/selected', 3.2],
    ['light', 'accent/focus', 'surface/selected', 3.26],
    ['light', 'border/input', 'surface/bg', 3.03],
    ['dark', 'danger/text', 'surface/overlay-pressed', 4.65],
    ['light', 'danger/text', 'surface/overlay-pressed', 4.63],
    ['dark', 'status/canceled', 'surface/overlay-pressed', 3.1],
    ['light', 'label/green', 'surface/overlay-pressed', 3.0],
  ])('%s %s on %s is %s', (mode, foreground, background, ratio) => {
    expect(contrast(mode, foreground, background)).toBeCloseTo(ratio, 1);
  });
});

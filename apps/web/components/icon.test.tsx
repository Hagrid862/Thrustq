// @vitest-environment jsdom
import { IconSearch } from '@tabler/icons-react';
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Icon, type IconSize } from './icon';

const svg = (element: React.ReactElement) => render(element).container.querySelector('svg') as SVGSVGElement;

describe('Icon', () => {
  afterEach(cleanup);

  it.each<[IconSize, number]>([
    [12, 3],
    [14, 36 / 14],
    [16, 2.25],
    [20, 1.8],
  ])('draws %i px with a stroke of 1.5 px on screen', (size, stroke) => {
    const icon = svg(<Icon as={IconSearch} size={size} />);
    expect(icon.getAttribute('width')).toBe(String(size));
    expect(icon.getAttribute('height')).toBe(String(size));
    expect(Number(icon.getAttribute('stroke-width'))).toBeCloseTo(stroke);
    expect((stroke * size) / 24).toBeCloseTo(1.5);
  });

  it('is 16 px, hidden from assistive tech and colored by the text around it', () => {
    const icon = svg(<Icon as={IconSearch} />);
    expect(icon.getAttribute('width')).toBe('16');
    expect(icon.getAttribute('aria-hidden')).toBe('true');
    expect(icon.getAttribute('stroke')).toBe('currentColor');
  });

  it('passes other props through to the svg', () => {
    expect(svg(<Icon as={IconSearch} className="muted" />).classList.contains('muted')).toBe(true);
  });
});

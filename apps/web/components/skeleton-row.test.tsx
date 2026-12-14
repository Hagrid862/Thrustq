// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { SkeletonRow, type SkeletonTitle } from './skeleton-row';

describe('SkeletonRow', () => {
  afterEach(cleanup);

  it('is a 36 px row of four decorative bars', () => {
    const { container } = render(<SkeletonRow />);
    const row = container.firstElementChild;
    expect(row?.getAttribute('aria-hidden')).toBe('true');
    expect(row?.classList.contains('h-row')).toBe(true);
    expect(row?.querySelectorAll('.bg-surface-skeleton')).toHaveLength(4);
    expect(row?.textContent).toBe('');
  });

  it.each<[SkeletonTitle, string]>([
    ['long', 'w-320'],
    ['medium', 'w-220'],
    ['short', 'w-140'],
  ])('draws the %s title bar', (title, width) => {
    const { container } = render(<SkeletonRow title={title} />);
    expect(container.querySelector(`.${width}`)).not.toBeNull();
  });
});

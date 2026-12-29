// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useListMotion } from './use-list-motion';

// jsdom has no Web Animations: what is asked of it is recorded, and a fade never finishes on its own.
const animated: Element[] = [];

beforeEach(() => {
  animated.length = 0;
  HTMLElement.prototype.animate = vi.fn(function (this: HTMLElement) {
    animated.push(this);
    return { finished: new Promise(() => {}) } as unknown as Animation;
  });
});

afterEach(() => {
  cleanup();
  delete (HTMLElement.prototype as Partial<HTMLElement>).animate;
});

function List({ keys }: { keys: readonly string[] | null }) {
  const ref = useRef<HTMLUListElement>(null);
  useListMotion(ref, keys);
  return (
    <ul ref={ref}>
      {keys?.map((key) => (
        <li key={key} data-motion-key={key} data-row={key}>
          <a href={`/${key}`} id={`link-${key}`}>
            {key}
          </a>
        </li>
      ))}
    </ul>
  );
}

const ghosts = () => [...document.querySelectorAll('[data-motion-ghost]')];

describe('useListMotion', () => {
  it('leaves what is there at first still', () => {
    render(<List keys={['a', 'b']} />);
    expect(animated).toEqual([]);
  });

  it('brings a row that comes in, and leaves the others', () => {
    const { rerender } = render(<List keys={['a']} />);
    rerender(<List keys={['a', 'b']} />);
    expect(animated.map((node) => node.textContent)).toEqual(['b']);
  });

  it('fades out a copy of a row that goes, which nothing can take for the row', () => {
    const { rerender } = render(<List keys={['a', 'b']} />);
    rerender(<List keys={['b']} />);
    const [ghost, ...rest] = ghosts();
    expect(rest).toEqual([]);
    expect(ghost?.textContent).toBe('a');
    expect(ghost?.getAttribute('aria-hidden')).toBe('true');
    expect(ghost?.hasAttribute('inert')).toBe(true);
    expect(ghost?.hasAttribute('data-row')).toBe(false);
    expect(ghost?.querySelector('a')?.hasAttribute('href')).toBe(false);
    expect(ghost?.querySelector('a')?.hasAttribute('id')).toBe(false);
    expect(animated).toContain(ghost);
  });

  it('moves nothing while the list is not known', () => {
    const { rerender } = render(<List keys={null} />);
    rerender(<List keys={['a']} />);
    expect(animated).toEqual([]);
  });

  it('goes on from where a moving row is seen, and takes its place, not that, for where it was', () => {
    // Rows of 40 px in the order of the list; `b` is drawn 12 px off its place while its motion runs.
    let shift = 0;
    vi.stubGlobal(
      'DOMMatrixReadOnly',
      class {
        m42 = shift;
      },
    );
    HTMLElement.prototype.getAnimations = function (this: HTMLElement) {
      return this.dataset.row === 'b' && shift !== 0 ? [{} as Animation] : [];
    };
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const index = this.dataset.row ? [...(this.parentElement?.children ?? [])].indexOf(this) : 0;
      return new DOMRect(0, index * 40 + (this.dataset.row === 'b' ? shift : 0), 100, 40);
    });
    const movesOfB = () =>
      vi
        .mocked(HTMLElement.prototype.animate)
        .mock.calls.filter((_, call) => animated[call]?.textContent === 'b')
        .map(([frames]) => (frames as Keyframe[])[0]?.transform);
    try {
      const { rerender } = render(<List keys={['a', 'b', 'c']} />);
      shift = 12;
      // The same rows, drawn again in the middle of a motion.
      rerender(<List keys={['a', 'b', 'c']} />);
      shift = 0;
      rerender(<List keys={['b', 'a', 'c']} />);
      expect(movesOfB()).toEqual(['translateY(40px)']);
      shift = 12;
      rerender(<List keys={['a', 'b', 'c']} />);
      expect(movesOfB()).toEqual(['translateY(40px)', 'translateY(-28px)']);
    } finally {
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
      delete (HTMLElement.prototype as Partial<HTMLElement>).getAnimations;
    }
  });
});

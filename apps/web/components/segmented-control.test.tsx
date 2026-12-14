// @vitest-environment jsdom
import { IconLayoutKanban, IconList } from '@tabler/icons-react';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SegmentedControl } from './segmented-control';

type View = 'list' | 'board' | 'timeline';

const views = [
  { value: 'list', label: 'List', icon: IconList },
  { value: 'board', label: 'Board', icon: IconLayoutKanban },
  { value: 'timeline', label: 'Timeline' },
] as const;

function Views({ iconOnly, onChange }: { iconOnly?: boolean; onChange?: (value: View) => void }) {
  const [view, setView] = useState<View>('list');
  return (
    <>
      <button type="button">Before</button>
      <SegmentedControl
        label="View"
        options={views}
        value={view}
        iconOnly={iconOnly}
        onValueChange={(value) => {
          setView(value);
          onChange?.(value);
        }}
      />
      <button type="button">After</button>
    </>
  );
}

const checked = () => screen.getByRole('radio', { checked: true });
const value = () => (checked() as HTMLInputElement).value;
/** The drawn segment around a radio. */
const segment = (name: string) => screen.getByRole('radio', { name }).closest('label') as HTMLLabelElement;

describe('SegmentedControl', () => {
  afterEach(cleanup);

  it('is a named radiogroup with one checked radio per option', () => {
    render(<Views />);
    expect(screen.getByRole('radiogroup', { name: 'View' })).toBeDefined();
    expect(screen.getAllByRole('radio').map((radio) => (radio as HTMLInputElement).value)).toEqual([
      'list',
      'board',
      'timeline',
    ]);
    expect(checked()).toBe(screen.getByRole('radio', { name: 'List' }));
    expect(segment('List').classList.contains('bg-surface-segment-selected')).toBe(true);
    expect(segment('Board').classList.contains('text-text-tertiary')).toBe(true);
  });

  it('greys a disabled segment out: it can not be chosen and the arrow keys skip it', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(
      <SegmentedControl
        label="View"
        options={[
          { value: 'list', label: 'List' },
          { value: 'board', label: 'Board', disabled: true },
        ]}
        value="list"
        onValueChange={onChange}
      />,
    );
    const board = screen.getByRole('radio', { name: 'Board' }) as HTMLInputElement;
    expect(board.disabled).toBe(true);
    expect(segment('Board').classList.contains('text-text-disabled')).toBe(true);
    await user.click(board);
    await user.tab();
    await user.keyboard('{ArrowRight}');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('enters on the selected segment and leaves with one Tab', async () => {
    const user = userEvent.setup();
    render(<Views />);
    await user.click(screen.getByRole('radio', { name: 'Board' }));
    await user.click(screen.getByRole('button', { name: 'Before' }));
    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole('radio', { name: 'Board' }));
    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'After' }));
    await user.tab({ shift: true });
    expect(document.activeElement).toBe(screen.getByRole('radio', { name: 'Board' }));
  });

  it('moves and selects with the arrow keys, wrapping at the ends', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Views onChange={onChange} />);
    await user.click(screen.getByRole('button', { name: 'Before' }));
    await user.tab();
    await user.keyboard('{ArrowRight}');
    expect(value()).toBe('board');
    expect(document.activeElement).toBe(checked());
    await user.keyboard('{ArrowDown}{ArrowRight}');
    expect(value()).toBe('list');
    await user.keyboard('{ArrowLeft}');
    expect(value()).toBe('timeline');
    await user.keyboard('{ArrowUp}');
    expect(value()).toBe('board');
    expect(onChange).toHaveBeenCalledTimes(5);
  });

  it('selects on click and does not report the current value again', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Views onChange={onChange} />);
    await user.click(screen.getByRole('radio', { name: 'List' }));
    expect(onChange).not.toHaveBeenCalled();
    await user.click(screen.getByRole('radio', { name: 'Board' }));
    expect(onChange).toHaveBeenCalledWith('board');
  });

  it('names icon-only segments by their label', () => {
    render(<Views iconOnly />);
    expect(segment('Board').textContent).toBe('');
    expect(segment('Board').querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
  });

  it('keeps the 44 px hit area of an icon-only segment inside its own width, so it never covers its neighbour', () => {
    render(<Views iconOnly />);
    const label = (name: string) => segment(name).closest('label') as HTMLElement;
    expect(label('List').classList.contains('before:max-w-full')).toBe(true);
    expect(label('Board').classList.contains('before:max-w-full')).toBe(true);
  });

  it('draws the focus ring inside the segment', () => {
    render(<Views />);
    expect(segment('List').classList.contains('has-focus-visible:-outline-offset-2')).toBe(true);
  });
});

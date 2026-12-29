// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Kbd } from './kbd';

describe('Kbd', () => {
  afterEach(cleanup);

  it('renders the key as a kbd element', () => {
    render(<Kbd>C</Kbd>);
    const key = screen.getByText('C');
    expect(key.tagName).toBe('KBD');
  });

  it('adds layout classes and passes other props through', () => {
    render(
      <Kbd className="ml-auto" aria-hidden>
        Esc
      </Kbd>,
    );
    const key = screen.getByText('Esc');
    expect(key.classList.contains('ml-auto')).toBe(true);
    expect(key.getAttribute('aria-hidden')).toBe('true');
  });
});

// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { ShellPlaceholder } from './shell-placeholder';

describe('ShellPlaceholder', () => {
  afterEach(cleanup);

  it('names the page in the header and shows the skeleton in the content card', () => {
    render(<ShellPlaceholder title="My issues" />);
    expect(screen.getByRole('heading', { level: 1, name: 'My issues' })).toBeDefined();
    expect(screen.getByRole('main').querySelector('[aria-busy="true"]')).not.toBeNull();
  });
});

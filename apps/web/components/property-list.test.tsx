// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PropertyList, PropertyRow, ValueText } from './property-list';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function show(phone: boolean) {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: phone && query === '(max-width: 767px)',
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
  render(
    <PropertyList summary="In Progress">
      <PropertyRow name="Status">
        <ValueText>In Progress</ValueText>
      </PropertyRow>
    </PropertyList>,
  );
}

describe('the property list', () => {
  it('is closed behind a "Properties" row on a phone, which opens it', async () => {
    show(true);
    const row = screen.getByRole('button', { name: /^Properties ?In Progress$/ });
    expect(row.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('term')).toBeNull();
    await userEvent.click(row);
    expect(screen.getByRole('button', { name: 'Properties' }).getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByRole('term').textContent).toBe('Status');
  });

  it('is only the list on a wider screen', () => {
    show(false);
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.getByRole('term').textContent).toBe('Status');
  });
});

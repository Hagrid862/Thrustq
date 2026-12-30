// @vitest-environment jsdom

import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { avatarColor } from '../lib/avatar';
import { Avatar } from './avatar';

const initialsOf = (avatar: HTMLElement) => avatar.querySelector('[data-initials]')?.getAttribute('data-initials');

describe('Avatar', () => {
  afterEach(cleanup);

  it('shows initials and is named after the person', () => {
    render(<Avatar name="Ana Kowalska" userId="user-1" />);
    const avatar = screen.getByRole('img', { name: 'Ana Kowalska' });
    expect(initialsOf(avatar)).toBe('AK');
    // Drawn by CSS, so they are no part of the name of a control that holds the avatar (WCAG 2.5.3).
    expect(avatar.textContent).toBe('');
    expect(avatar.querySelector('img')).toBeNull();
    expect(avatar.classList.contains('size-4.5')).toBe(true);
    expect(avatar.classList.contains('text-avatar-sm')).toBe(true);
  });

  it.each([
    [14, 'text-avatar-sm'],
    [16, 'text-avatar-sm'],
    [18, 'text-avatar-sm'],
    [20, 'text-micro'],
  ] as const)('is %i px with %s initials', (size, type) => {
    render(<Avatar name="Ben Lee" userId="user-2" size={size} />);
    const avatar = screen.getByRole('img', { name: 'Ben Lee' });
    expect(avatar.classList.contains(`size-${size / 4}`)).toBe(true);
    expect(avatar.classList.contains(type)).toBe(true);
  });

  it('takes its swatch from the user id, not the name', () => {
    render(
      <>
        <Avatar name="Ana" userId="user-1" />
        <Avatar name="Renamed" userId="user-1" />
        <Avatar name="Override" userId="user-1" color="16" />
      </>,
    );
    const swatch = `bg-avatar-${avatarColor('user-1')}`;
    expect(screen.getByRole('img', { name: 'Ana' }).classList.contains(swatch)).toBe(true);
    expect(screen.getByRole('img', { name: 'Renamed' }).classList.contains(swatch)).toBe(true);
    expect(screen.getByRole('img', { name: 'Override' }).classList.contains('bg-avatar-16')).toBe(true);
  });

  it('puts a decorative picture over the initials, which stay as the fallback', () => {
    render(<Avatar name="Ana Kowalska" userId="user-1" src="/ana (1).png" />);
    const avatar = screen.getByRole('img', { name: 'Ana Kowalska' });
    const picture = avatar.querySelector<HTMLElement>('[style]');
    expect(picture?.style.backgroundImage).toBe('url("/ana (1).png")');
    expect(picture?.getAttribute('aria-hidden')).toBe('true');
    expect(initialsOf(avatar)).toBe('AK');
  });
});

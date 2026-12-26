// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { AuthBrandHero } from './auth-brand-hero';

describe('AuthBrandHero', () => {
  afterEach(cleanup);

  it('is the slim card with the lockup and the headline, without a grid or a preview', () => {
    render(<AuthBrandHero headline="Fast issues" />);
    const hero = screen.getByRole('region', { name: 'About Thrustq' });
    expect(hero.querySelector('.auth-grid')).toBeNull();
    expect(within(hero).getByText('Thrustq')).toBeTruthy();
    expect(within(hero).getByText('Fast issues').className).toContain('text-text-secondary');
  });
});

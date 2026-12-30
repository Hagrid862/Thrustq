// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { StepSwap } from './step-swap';

describe('StepSwap', () => {
  afterEach(cleanup);

  it('shows only the new step, with its own state, once the old one has faded', () => {
    const { rerender } = render(
      <StepSwap step="email">
        <input aria-label="Email" defaultValue="ada@example.com" />
      </StepSwap>,
    );
    rerender(
      <StepSwap step="sent">
        <p>Check your email</p>
      </StepSwap>,
    );
    // jsdom runs no transitions, so the old step leaves at once.
    expect(screen.queryByLabelText('Email')).toBeNull();
    expect(screen.getByText('Check your email')).toBeTruthy();
    rerender(
      <StepSwap step="email">
        <input aria-label="Email" defaultValue="" />
      </StepSwap>,
    );
    expect(screen.queryByText('Check your email')).toBeNull();
    expect(screen.getByLabelText<HTMLInputElement>('Email').value).toBe('');
  });

  it('keeps what is in a step while it stays the same one', () => {
    const { rerender } = render(
      <StepSwap step="email">
        <input aria-label="Email" />
      </StepSwap>,
    );
    const input = screen.getByLabelText('Email');
    rerender(
      <StepSwap step="email">
        <input aria-label="Email" />
      </StepSwap>,
    );
    expect(screen.getByLabelText('Email')).toBe(input);
  });
});

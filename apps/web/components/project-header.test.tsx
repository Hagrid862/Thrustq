// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setViewportWidth } from '../lib/testing/viewport';
import { ProjectViews } from './project-header';

const board = vi.hoisted(() => ({ keepLoading: vi.fn(() => () => {}) }));

vi.mock('./lazy-issue-board', () => ({ keepLoadingIssueBoard: board.keepLoading }));

afterEach(() => {
  cleanup();
  board.keepLoading.mockClear();
});

describe('the board’s code and the List | Board switch (#609)', () => {
  it('is fetched as soon as the switch is drawn', () => {
    setViewportWidth(1280);
    render(<ProjectViews />);
    expect(board.keepLoading).toHaveBeenCalledOnce();
  });

  it('is not fetched by a phone, which has no board, until the window has one', () => {
    setViewportWidth(390, 'coarse');
    render(<ProjectViews />);
    expect(board.keepLoading).not.toHaveBeenCalled();
    // Turned on its side.
    act(() => setViewportWidth(844, 'coarse'));
    expect(board.keepLoading).toHaveBeenCalledOnce();
  });
});

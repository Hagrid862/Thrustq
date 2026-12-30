// @vitest-environment jsdom
import { cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { toast } from '../lib/toast';
import { LazyInviteDialog } from './lazy-invite-dialog';

vi.mock('../lib/toast', () => ({ toast: vi.fn() }));
vi.mock('../lib/report-error', () => ({ safeReportError: vi.fn() }));
// The chunk can't be fetched.
vi.mock('./invite-dialog', () => {
  throw new Error('Failed to fetch the chunk');
});

afterEach(cleanup);

describe('LazyInviteDialog', () => {
  const scope = { kind: 'workspace' } as const;

  it('loads nothing while closed', () => {
    const onOpenChange = vi.fn();
    render(<LazyInviteDialog open={false} onOpenChange={onOpenChange} scope={scope} />);
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(toast).not.toHaveBeenCalled();
  });

  it('closes again and says so when it can’t be fetched', async () => {
    const onOpenChange = vi.fn();
    render(<LazyInviteDialog open onOpenChange={onOpenChange} scope={scope} />);
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(toast).toHaveBeenCalledWith('Couldn’t open the invite dialog. Try again.');
  });
});

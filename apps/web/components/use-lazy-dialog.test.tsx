// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { toast } from '../lib/toast';
import { lazyDialog, useLazyDialog } from './use-lazy-dialog';

vi.mock('../lib/toast', () => ({ toast: vi.fn() }));
vi.mock('../lib/report-error', () => ({ safeReportError: vi.fn() }));

afterEach(cleanup);
beforeEach(() => vi.clearAllMocks());

type Props = { open: boolean; onOpenChange: (open: boolean) => void };

const Dialog = ({ open }: Props) => <p>{open ? 'open' : 'closed'}</p>;

const source = (fetchDialog: () => Promise<typeof Dialog>, ahead: boolean) =>
  lazyDialog(fetchDialog, { failed: 'Couldn’t open it.', ahead });

function Opener({ of, ...props }: Props & { of: ReturnType<typeof source> }) {
  const Loaded = useLazyDialog(of, props.open, props.onOpenChange);
  return Loaded ? <Loaded {...props} /> : null;
}

describe('useLazyDialog', () => {
  it('fetches ahead while closed, so the dialog opens in the same draw', async () => {
    const fetchDialog = vi.fn(async () => Dialog);
    const of = source(fetchDialog, true);
    const { rerender } = render(<Opener of={of} open={false} onOpenChange={vi.fn()} />);
    await screen.findByText('closed');
    rerender(<Opener of={of} open onOpenChange={vi.fn()} />);
    expect(screen.getByText('open')).toBeTruthy();
    expect(fetchDialog).toHaveBeenCalledTimes(1);
  });

  it('fetches nothing while closed unless asked to', () => {
    const fetchDialog = vi.fn(async () => Dialog);
    const of = source(fetchDialog, false);
    render(<Opener of={of} open={false} onOpenChange={vi.fn()} />);
    expect(fetchDialog).not.toHaveBeenCalled();
  });

  it('says nothing when a fetch ahead fails, and fetches again when the connection returns', async () => {
    const fetchDialog = vi.fn(async () => Dialog).mockRejectedValueOnce(new Error('offline'));
    const of = source(fetchDialog, true);
    const onOpenChange = vi.fn();
    render(<Opener of={of} open={false} onOpenChange={onOpenChange} />);
    await waitFor(() => expect(fetchDialog).toHaveBeenCalledTimes(1));
    window.dispatchEvent(new Event('online'));
    await screen.findByText('closed');
    expect(toast).not.toHaveBeenCalled();
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it('tries again when the dialog is opened after a failed fetch', async () => {
    const fetchDialog = vi.fn(async () => Dialog).mockRejectedValueOnce(new Error('offline'));
    const of = source(fetchDialog, true);
    const { rerender } = render(<Opener of={of} open={false} onOpenChange={vi.fn()} />);
    await waitFor(() => expect(fetchDialog).toHaveBeenCalledTimes(1));
    rerender(<Opener of={of} open onOpenChange={vi.fn()} />);
    await screen.findByText('open');
  });
});

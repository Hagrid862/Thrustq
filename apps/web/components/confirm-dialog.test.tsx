// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useRef, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Button } from './button';
import { ConfirmDialog } from './confirm-dialog';

const impact = 'Ana will lose access to 3 private projects. 12 issues will be unassigned.';

function renderDestructive(onConfirm: () => void | PromiseLike<void> = vi.fn(), extra: { unavailable?: string } = {}) {
  const user = userEvent.setup();
  const onCancel = vi.fn();
  render(
    <ConfirmDialog
      tone="danger"
      title="Remove Ana?"
      confirmLabel="Remove Ana"
      onConfirm={onConfirm}
      onCancel={onCancel}
      trigger={<Button>Remove</Button>}
      {...extra}
    >
      {impact}
    </ConfirmDialog>,
  );
  const trigger = screen.getByRole('button', { name: 'Remove' });
  return { user, trigger, onCancel };
}

const cancelButton = () => screen.getByRole('button', { name: 'Cancel' });
const confirmButton = (name = 'Remove Ana') => screen.getByRole('button', { name });

function FromMenu() {
  const [open, setOpen] = useState(false);
  const moreRef = useRef<HTMLButtonElement>(null);
  return (
    <>
      <Button ref={moreRef}>More</Button>
      <Button onClick={() => setOpen(true)}>Delete comment</Button>
      <ConfirmDialog
        tone="danger"
        open={open}
        onOpenChange={setOpen}
        returnFocus={moreRef}
        title="Delete this comment?"
        confirmLabel="Delete comment"
        onConfirm={() => {}}
      >
        It will be gone for everyone.
      </ConfirmDialog>
    </>
  );
}

describe('ConfirmDialog', () => {
  afterEach(cleanup);

  describe('destructive', () => {
    it('is a modal alert dialog named by its title and described by its body', async () => {
      const { user, trigger } = renderDestructive();
      await user.click(trigger);
      const dialog = screen.getByRole('alertdialog', { name: 'Remove Ana?' });
      expect(dialog.getAttribute('aria-modal')).toBe('true');
      const describedBy = dialog.getAttribute('aria-describedby');
      expect(describedBy && document.getElementById(describedBy)?.textContent).toBe(impact);
      expect(confirmButton().className).toContain('bg-danger-button');
      expect(cancelButton().className).toContain('shadow-control');
      // Cancel first, then the confirm button, right-aligned.
      expect(cancelButton().compareDocumentPosition(confirmButton()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it('focuses Cancel first, the least destructive button', async () => {
      const { user, trigger } = renderDestructive();
      await user.click(trigger);
      await waitFor(() => expect(document.activeElement).toBe(cancelButton()));
    });

    it('traps focus between its buttons', async () => {
      const { user, trigger } = renderDestructive();
      await user.click(trigger);
      await waitFor(() => expect(document.activeElement).toBe(cancelButton()));
      await user.tab();
      expect(document.activeElement).toBe(confirmButton());
      await user.tab();
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Close dialog' }));
      await user.tab();
      await waitFor(() => expect(document.activeElement).toBe(cancelButton()));
      // And backwards: past the start to the "×", then to the action.
      await user.tab({ shift: true });
      await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Close dialog' })));
      await user.tab({ shift: true });
      await waitFor(() => expect(document.activeElement).toBe(confirmButton()));
    });

    it('cancels on Esc and returns focus to the trigger', async () => {
      const onConfirm = vi.fn();
      const { user, trigger, onCancel } = renderDestructive(onConfirm);
      await user.click(trigger);
      await user.keyboard('{Escape}');
      await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
      expect(document.activeElement).toBe(trigger);
      expect(onCancel).toHaveBeenCalledOnce();
      expect(onConfirm).not.toHaveBeenCalled();
    });

    it('cancels with the Cancel button', async () => {
      const onConfirm = vi.fn();
      const { user, trigger, onCancel } = renderDestructive(onConfirm);
      await user.click(trigger);
      await user.click(cancelButton());
      await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
      expect(document.activeElement).toBe(trigger);
      expect(onCancel).toHaveBeenCalledOnce();
      expect(onConfirm).not.toHaveBeenCalled();
    });

    it('stays open on a scrim click', async () => {
      const onConfirm = vi.fn();
      const { user, trigger } = renderDestructive(onConfirm);
      await user.click(trigger);
      const scrim = document.querySelector('.bg-overlay-scrim');
      expect(scrim).toBeTruthy();
      await user.click(scrim as Element);
      expect(screen.getByRole('alertdialog')).toBeTruthy();
      expect(onConfirm).not.toHaveBeenCalled();
    });

    it('runs the action and closes', async () => {
      const onConfirm = vi.fn();
      const { user, trigger } = renderDestructive(onConfirm);
      await user.click(trigger);
      await user.click(confirmButton());
      expect(onConfirm).toHaveBeenCalledOnce();
      await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
      expect(document.activeElement).toBe(trigger);
    });

    it('is busy while the action runs, ignoring Esc and Cancel, and closes when it settles', async () => {
      let resolve = () => {};
      const onConfirm = vi.fn(() => new Promise<void>((done) => (resolve = done)));
      const { user, trigger, onCancel } = renderDestructive(onConfirm);
      await user.click(trigger);
      await user.click(confirmButton());
      expect(confirmButton().getAttribute('aria-busy')).toBe('true');
      expect(confirmButton().getAttribute('aria-disabled')).toBe('true');
      await user.click(confirmButton());
      await user.keyboard('{Escape}');
      await user.click(cancelButton());
      expect(screen.getByRole('alertdialog')).toBeTruthy();
      expect(onConfirm).toHaveBeenCalledOnce();
      expect(onCancel).not.toHaveBeenCalled();
      await act(async () => resolve());
      await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    });

    it('waits for any thenable, not only a native promise', async () => {
      let resolve = () => {};
      const thenable: PromiseLike<void> = {
        // biome-ignore lint/suspicious/noThenProperty: a promise-like from another library is what this tests.
        then: (onFulfilled, onRejected) => new Promise<void>((done) => (resolve = done)).then(onFulfilled, onRejected),
      };
      const { user, trigger } = renderDestructive(() => thenable);
      await user.click(trigger);
      await user.click(confirmButton());
      expect(confirmButton().getAttribute('aria-busy')).toBe('true');
      expect(screen.getByRole('alertdialog')).toBeTruthy();
      await act(async () => resolve());
      await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    });

    it('stays open when the action fails, ready to retry', async () => {
      const onConfirm = vi.fn(() => Promise.reject(new Error('offline')));
      const { user, trigger } = renderDestructive(onConfirm);
      await user.click(trigger);
      await user.click(confirmButton());
      await waitFor(() => expect(confirmButton().getAttribute('aria-busy')).toBeNull());
      expect(screen.getByRole('alertdialog')).toBeTruthy();
      await user.click(confirmButton());
      expect(onConfirm).toHaveBeenCalledTimes(2);
    });

    it('explains why the action is unavailable and does not run it', async () => {
      const onConfirm = vi.fn();
      const { user, trigger } = renderDestructive(onConfirm, { unavailable: 'Needs a connection' });
      await user.click(trigger);
      const button = confirmButton();
      expect(button.getAttribute('aria-disabled')).toBe('true');
      const note = document.getElementById(button.getAttribute('aria-describedby') ?? '');
      expect(note?.textContent).toBe('Needs a connection');
      await user.click(button);
      expect(onConfirm).not.toHaveBeenCalled();
      expect(screen.getByRole('alertdialog')).toBeTruthy();
    });
  });

  describe('default', () => {
    function renderConfirm(onConfirm = vi.fn()) {
      const user = userEvent.setup();
      render(
        <ConfirmDialog
          title="Make Web public?"
          confirmLabel="Make public"
          onConfirm={onConfirm}
          trigger={<Button>Change visibility</Button>}
        >
          Everyone in the workspace will see its 42 issues.
        </ConfirmDialog>,
      );
      return { user, trigger: screen.getByRole('button', { name: 'Change visibility' }) };
    }

    it('is a modal dialog with a primary confirm button that has focus first', async () => {
      const { user, trigger } = renderConfirm();
      await user.click(trigger);
      const dialog = screen.getByRole('dialog', { name: 'Make Web public?' });
      expect(dialog.getAttribute('aria-modal')).toBe('true');
      expect(screen.queryByRole('alertdialog')).toBeNull();
      expect(confirmButton('Make public').className).toContain('bg-accent-button');
      await waitFor(() => expect(document.activeElement).toBe(confirmButton('Make public')));
    });

    it('stays open on a scrim click and closes on Esc, returning focus', async () => {
      const onConfirm = vi.fn();
      const { user, trigger } = renderConfirm(onConfirm);
      await user.click(trigger);
      await user.click(document.querySelector('.bg-overlay-scrim') as Element);
      expect(screen.getByRole('dialog')).toBeTruthy();
      await user.keyboard('{Escape}');
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(document.activeElement).toBe(trigger);
      expect(onConfirm).not.toHaveBeenCalled();
    });

    it('confirms with Enter on the focused confirm button', async () => {
      const onConfirm = vi.fn();
      const { user, trigger } = renderConfirm(onConfirm);
      await user.click(trigger);
      await waitFor(() => expect(document.activeElement).toBe(confirmButton('Make public')));
      await user.keyboard('{Enter}');
      expect(onConfirm).toHaveBeenCalledOnce();
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    });
  });

  it('can be opened without a trigger and return focus to a given element', async () => {
    const user = userEvent.setup();
    render(<FromMenu />);
    await user.click(screen.getByRole('button', { name: 'Delete comment' }));
    expect(screen.getByRole('alertdialog', { name: 'Delete this comment?' })).toBeTruthy();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'More' }));
  });
});

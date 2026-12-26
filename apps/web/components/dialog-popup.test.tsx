// @vitest-environment jsdom
import { Dialog } from '@base-ui/react/dialog';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { coarsePointer } from '../lib/coarse-pointer';
import { DialogPopup } from './dialog-popup';

function Form() {
  return (
    <Dialog.Root open>
      <Dialog.Portal>
        <DialogPopup>
          <Dialog.Title>Create team</Dialog.Title>
          {/* biome-ignore lint/a11y/noAutofocus: what the form dialogs do. */}
          <input aria-label="Name" autoFocus={!coarsePointer()} />
        </DialogPopup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

const pointer = (coarse: boolean) =>
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: coarse && query === '(pointer: coarse)' }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('DialogPopup focus', () => {
  it('starts on the first field with a mouse', async () => {
    pointer(false);
    render(<Form />);
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText('Name')));
  });

  it('starts on the dialog itself with a finger, so no keyboard opens over it', async () => {
    pointer(true);
    render(<Form />);
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('dialog')));
  });
});

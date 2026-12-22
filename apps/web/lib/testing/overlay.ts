import { screen, waitFor } from '@testing-library/react';
import { expect } from 'vitest';

/**
 * The open picker's list, once its filter input has the focus. A picker is in the document before Base UI moves the
 * focus into it (a frame later), and keys pressed in between go to the element that had it.
 */
export async function findPicker(name: string | RegExp): Promise<HTMLElement> {
  const list = await screen.findByRole('listbox', { name });
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('combobox', { name })));
  return list;
}

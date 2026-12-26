import { useCallback, useState } from 'react';

/**
 * A dialog's `finalFocus` for one opened without a `Dialog.Trigger`: what had focus when it opened. Base UI looks for
 * that after the form's `autoFocus` has moved on, and focus ends on `<body>`. An opener that is gone by the close (a
 * menu item, the button of an empty state) leaves it to Base UI.
 */
export function useReturnFocus(open: boolean): () => HTMLElement | true {
  const [seen, setSeen] = useState<{ open: boolean; opener: Element | null }>({ open: false, opener: null });
  // Read while the opening renders, before anything of the dialog is in the page.
  if (seen.open !== open) setSeen({ open, opener: open ? document.activeElement : seen.opener });
  const { opener } = seen;
  return useCallback(
    () => (opener instanceof HTMLElement && opener !== document.body && opener.isConnected ? opener : true),
    [opener],
  );
}

import type { ReactElement } from 'react';

/** What every issue picker takes (F8): the issue, the button that opens it, and optionally the open state. */
export type IssuePickerProps = {
  issueId: string;
  /** The cell or button that opens the picker; the picker puts focus back on it on close. */
  trigger: ReactElement;
  /** Controlled open state, for the `S`, `P`, `A`, `L` shortcuts and the issue menu. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Where focus goes when the picker closes, instead of the trigger: the row of a list. `null` falls back to the trigger. */
  returnFocusTo?: () => HTMLElement | null;
};

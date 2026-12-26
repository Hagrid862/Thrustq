/** The columns of the members list, shared by its headings, its rows and the pending invitations under it. */
export const memberColumns = {
  name: 'md:w-240 md:shrink-0',
  role: 'flex w-96 shrink-0 justify-start max-md:col-start-2 max-md:row-start-2 max-md:w-auto',
  /**
   * A row is one line of columns. On a phone it is a grid: the avatar, the name over the address, under them the role (or
   * "Resend"), and "⋯" at the end, so that nothing takes room from the name and the address.
   */
  row: 'flex items-center gap-12 max-md:grid max-md:h-auto max-md:grid-cols-[18px_minmax(0,1fr)_auto] max-md:gap-y-2 max-md:py-8',
  more: 'flex w-24 shrink-0 justify-center max-md:col-start-3 max-md:row-start-1 max-md:w-32',
  /** A name or an address: cut on a wide row, whole on a phone's. */
  wrap: 'truncate max-md:whitespace-normal max-md:wrap-anywhere',
};

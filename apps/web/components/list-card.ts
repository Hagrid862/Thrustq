/** A short list on a page of one thing (its milestones, projects, initiatives): quiet rows in a card. */
export const listCardClass =
  'm-0 flex list-none flex-col gap-2 rounded-12 border border-transparent bg-surface-raised p-8 shadow-card';

export const listRowClass = 'flex min-h-menu-item flex-wrap items-center gap-x-12 gap-y-4 px-8 py-4 max-md:min-h-44';

/** The row's name, a link to the thing. */
export const listLinkClass =
  'touch-target min-w-0 rounded-4 text-body-medium text-text-primary outline-offset-2 hover:underline';

/** What a row says about it: beside the name, and on a phone on a line of its own, under the name and its menu. */
export const listMetaClass = 'flex flex-wrap items-center gap-12 max-md:order-last max-md:basis-full';

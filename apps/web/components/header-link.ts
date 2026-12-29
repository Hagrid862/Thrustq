import { buttonClass } from './button';

/** A link in a page header or a card that reads as a text button. Its own file, so a page doesn't load another for it. */
export const headerLink = `${buttonClass('text', 'small')} max-md:min-h-11`;

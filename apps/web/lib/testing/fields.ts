/** Using the library's fields in a test: they are not native `select` and date inputs, so a test drives them as a person does. */
import { screen, within } from '@testing-library/react';
import type { UserEvent } from '@testing-library/user-event';

/** Opens a `Select` and presses the option of that name. */
export async function chooseOption(user: UserEvent, trigger: HTMLElement, name: string | RegExp): Promise<void> {
  await user.click(trigger);
  await user.click(await screen.findByRole('option', { name }));
}

/** The names of a `Select`'s options, read from its menu, which is closed again. */
export async function optionNames(user: UserEvent, trigger: HTMLElement): Promise<string[]> {
  await user.click(trigger);
  const names = within(await screen.findByRole('listbox'))
    .getAllByRole('option')
    .map((option) => option.textContent ?? '');
  await user.keyboard('{Escape}');
  return names;
}

/** Types a day ("December 31, 2026") into a `DateInput` and leaves it, which is when the field takes it; '' empties it. */
export async function typeDay(user: UserEvent, field: HTMLElement, text: string): Promise<void> {
  await user.clear(field);
  if (text !== '') await user.type(field, text);
  await user.tab();
}

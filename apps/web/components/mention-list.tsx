import { cx } from '../lib/cx';
import type { MentionPerson } from '../lib/mention-picker';
import { Avatar } from './avatar';
import { overlayItemClass, overlaySurface } from './overlay';

type Props = {
  /** The list's id, for the editor's `aria-controls`. */
  id: string;
  /** Option `index` has the id `optionId(id, index)`, for the editor's `aria-activedescendant`. */
  people: readonly MentionPerson[];
  active: number;
  onActiveChange: (index: number) => void;
  onPick: (person: MentionPerson) => void;
  /** Where it sits, in the box around the field. Either `top` (below the caret) or `bottom` (above it). */
  style: { top?: number; bottom?: number; left: number };
};

export const mentionOptionId = (listId: string, index: number) => `${listId}-option-${index}`;

/**
 * The list of the `@` picker (components.md, "Mention picker"): a `listbox` on `surface/overlay` at the caret, one
 * `picker/item` per person (avatar, name, e-mail when it differs). Focus never enters it: the field keeps it and points
 * at the active option with `aria-activedescendant`, so the keys and the text go on working. A press on an option does
 * not take focus either, or the field would blur (and a description would close).
 */
export function MentionList({ id, people, active, onActiveChange, onPick, style }: Props) {
  return (
    <div
      id={id}
      role="listbox"
      aria-label="People"
      onMouseDown={(event) => event.preventDefault()}
      style={style}
      className={cx(overlaySurface, 'absolute z-10 flex w-280 max-w-full flex-col p-4')}
    >
      {people.map((person, index) => {
        const showEmail = person.email && person.email !== person.name;
        return (
          // biome-ignore lint/a11y/useKeyWithClickEvents: the keys are the field's (arrows and Enter); a press is for the mouse.
          // biome-ignore lint/a11y/useFocusableInteractive: see the list.
          <div
            key={person.id}
            id={mentionOptionId(id, index)}
            role="option"
            aria-selected={index === active}
            data-highlighted={index === active ? '' : undefined}
            onMouseMove={() => index !== active && onActiveChange(index)}
            onClick={() => onPick(person)}
            className={overlayItemClass}
          >
            <span aria-hidden className="grid size-16 shrink-0 place-items-center">
              <Avatar name={person.name} userId={person.id} size={16} />
            </span>
            <span className="min-w-0 flex-1 truncate">{person.name}</span>
            {showEmail && <span className="min-w-0 truncate text-small text-text-tertiary">{person.email}</span>}
          </div>
        );
      })}
    </div>
  );
}

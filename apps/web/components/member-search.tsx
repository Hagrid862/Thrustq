'use client';

import { Appear } from './appear';
import { TextInput } from './text-input';

type Props = {
  query: string;
  onQueryChange: (query: string) => void;
  /** How many people match. */
  found: number;
};

/**
 * The search field over the members list (#700): by name or email, in the local copy, so it works offline. `Escape`
 * empties it. A screen reader is told how many match while typing, and nothing matching is said in words.
 */
export function MemberSearch({ query, onQueryChange, found }: Props) {
  const searching = query.trim() !== '';
  return (
    <div className="flex flex-col">
      <TextInput
        type="search"
        aria-label="Search members"
        placeholder="Search by name or email"
        autoComplete="off"
        spellCheck={false}
        value={query}
        onChange={(event) => onQueryChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== 'Escape' || !query) return;
          event.preventDefault();
          event.stopPropagation();
          onQueryChange('');
        }}
      />
      <p role="status" className="sr-only">
        {searching && found > 0 ? `${found} ${found === 1 ? 'member' : 'members'} found` : ''}
      </p>
      <Appear>
        {searching && found === 0 && (
          <div className="motion-fold">
            <p role="status" className="m-0 px-4 py-2 text-small text-text-secondary">
              No members match “{query.trim()}”.
            </p>
          </div>
        )}
      </Appear>
    </div>
  );
}

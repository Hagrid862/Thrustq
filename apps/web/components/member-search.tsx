'use client';

import { IconSearch } from '@tabler/icons-react';
import { EmptyBody } from './empty-state';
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
    <div className="flex flex-col gap-8 pb-4">
      {/* As wide as the table it searches. */}
      <TextInput
        type="search"
        aria-label="Search members"
        placeholder="Search by name or email…"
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
      {searching && found === 0 && (
        <EmptyBody
          icon={IconSearch}
          status
          sentence={`No members match “${query.trim()}”.`}
          hint="Try another name or email address."
        />
      )}
    </div>
  );
}

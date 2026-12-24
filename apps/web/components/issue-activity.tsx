'use client';

import { IconBrandGithub } from '@tabler/icons-react';
import { type ActivityLine, useActivityLine } from '../lib/issue/activity';
import { useRelativeTime } from '../lib/issue/use-now';
import { fullDate } from '../lib/list/format-date';
import { Avatar } from './avatar';
import { Icon } from './icon';

/**
 * One entry of the issue's Activity (components.md `issue/activity`, glossary N4): avatar, the person and what they did in
 * the past tense in one line, and when, at the right edge. The sentence is built from the local copy for this viewer: a project they can't see is
 * "another project", never its name (ADR 0002, "Access loss: the guarantee"). Entries are read-only and never edited.
 * A person who has left the workspace keeps their name, with "(former member)" (D9).
 *
 * The rollover of a cycle (P3) is the one entry that is not a person's action: the job wrote it, recorded as the owner of
 * the cycle settings because every entry needs a person. It reads "Moved to Cycle 5 (rollover)" with no name and no avatar.
 * A status the GitHub integration changed (#693) is recorded under its owner the same way, and reads "GitHub changed …".
 */
export function IssueActivity({ eventId }: { eventId: string }) {
  const line = useActivityLine(eventId);
  return line ? <ActivityEntry line={line} /> : null;
}

function ActivityEntry({ line }: { line: ActivityLine }) {
  const ago = useRelativeTime(line.createdAt);
  const github = line.via === 'github';
  const name = github ? 'GitHub' : (line.actor?.name ?? 'Unknown member');
  const rollover = line.kind === 'cycle_rollover';

  return (
    <div className="flex items-start gap-12 rounded-6 px-8 py-6">
      <span className="flex h-20 shrink-0 items-center">
        {/* The name is in the sentence next to it. */}
        {rollover ? (
          <span aria-hidden className="size-18" />
        ) : github ? (
          <Icon as={IconBrandGithub} size={16} className="mx-1 text-text-secondary" />
        ) : (
          line.actor && <Avatar aria-hidden name={line.actor.name} userId={line.actorId} size={18} />
        )}
      </span>
      <p className="m-0 min-h-20 min-w-0 flex-1 text-body text-text-secondary [overflow-wrap:anywhere]">
        {rollover ? (
          `${line.text.charAt(0).toUpperCase()}${line.text.slice(1)}`
        ) : (
          <>
            {name}
            {!github && line.actor?.former && <span className="text-text-tertiary"> (former member)</span>} {line.text}
          </>
        )}
      </p>
      <time
        dateTime={line.createdAt}
        title={fullDate(line.createdAt)}
        className="flex h-20 shrink-0 items-center text-small text-text-tertiary"
      >
        {ago}
      </time>
    </div>
  );
}

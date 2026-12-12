'use client';

import { useActivityLine } from '../lib/issue/activity';
import { relativeTime } from '../lib/issue/relative-time';
import { useNow } from '../lib/issue/use-now';
import { fullDate } from '../lib/list/format-date';
import { Avatar } from './avatar';

/**
 * One entry of the issue's Activity (components.md `issue/activity`, glossary N4): avatar, the person, what they did in
 * the past tense, and when. The sentence is built from the local copy for this viewer: a project they can't see is
 * "another project", never its name (ADR 0002, "Access loss: the guarantee"). Entries are read-only and never edited.
 * A person who has left the workspace keeps their name, with "(former member)" (D9).
 */
export function IssueActivity({ eventId }: { eventId: string }) {
  const line = useActivityLine(eventId);
  const now = useNow();
  if (!line) return null;
  const name = line.actor?.name ?? 'Unknown member';

  return (
    <div className="flex items-start gap-8">
      <span className="flex h-24 shrink-0 items-center">
        {/* The name is in the sentence next to it. */}
        {line.actor && <Avatar aria-hidden name={line.actor.name} userId={line.actorId} size={20} />}
      </span>
      <p className="m-0 flex min-h-24 min-w-0 items-center text-small text-text-secondary">
        <span className="[overflow-wrap:anywhere]">
          <span className="text-body-medium text-text-primary">{name}</span>
          {line.actor?.former && <span className="text-text-tertiary"> (former member)</span>} {line.text}
          <time dateTime={line.createdAt} title={fullDate(line.createdAt)} className="ml-8 text-text-tertiary">
            {relativeTime(line.createdAt, new Date(now))}
          </time>
        </span>
      </p>
    </div>
  );
}

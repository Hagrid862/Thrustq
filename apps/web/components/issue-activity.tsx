'use client';

import { IconBrandGithub, IconBrandGitlab } from '@tabler/icons-react';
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
 * What a job did (a cycle rollover, P3; auto-close and auto-archive, #697) is not a person's action: it is recorded as the
 * owner of the settings because every entry needs a person. It reads "Moved to Cycle 5 (rollover)", with no name and no
 * avatar. A status the GitHub integration changed (#693) is recorded under its owner the same way, and reads "GitHub
 * changed …"; one from GitLab reads "GitLab changed …".
 */
export function IssueActivity({ eventId }: { eventId: string }) {
  const line = useActivityLine(eventId);
  return line ? <ActivityEntry line={line} /> : null;
}

const INTEGRATIONS = {
  github: { name: 'GitHub', icon: IconBrandGithub },
  gitlab: { name: 'GitLab', icon: IconBrandGitlab },
};

function ActivityEntry({ line }: { line: ActivityLine }) {
  const ago = useRelativeTime(line.createdAt);
  const integration = line.via && INTEGRATIONS[line.via];
  const name = integration ? integration.name : (line.actor?.name ?? 'Unknown member');
  const { automatic } = line;

  return (
    // Inset as a comment's avatar is inside its card (1 px edge, 4 and 8), so the faces stand in one column.
    <div className="flex items-start gap-12 rounded-8 border-x border-transparent px-12 py-6">
      <span className="flex h-20 shrink-0 items-center">
        {/* The name is in the sentence next to it. */}
        {automatic ? (
          <span aria-hidden className="size-18" />
        ) : integration ? (
          <Icon as={integration.icon} size={16} className="mx-1 text-text-secondary" />
        ) : (
          line.actor && <Avatar aria-hidden name={line.actor.name} userId={line.actorId} size={18} />
        )}
      </span>
      <p className="m-0 min-h-20 min-w-0 flex-1 text-body text-text-secondary [overflow-wrap:anywhere]">
        {automatic ? (
          `${line.text.charAt(0).toUpperCase()}${line.text.slice(1)}`
        ) : (
          <>
            {name}
            {!integration && line.actor?.former && <span className="text-text-tertiary"> (former member)</span>}{' '}
            {line.text}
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

'use client';

import { useId, useState } from 'react';
import { diffLines } from '../lib/issue/line-diff';
import type { DescriptionDraft } from '../lib/local-db';
import { safeReportError } from '../lib/report-error';
import { useQuery } from '../lib/store';
import { useConnectionGuard, useSyncEngine, useSyncIdentity } from '../lib/sync/provider';
import { toast } from '../lib/toast';
import { Appear } from './appear';
import { Button } from './button';

type Props = {
  issueId: string;
  /** What the issue says now (the other person's text, once the pull has brought it). */
  current: string;
  /** The version of `current`. */
  currentVersion: number;
  draft: DescriptionDraft;
  canEdit: boolean;
};

/**
 * Who changed the description: the author of the newest `description_changed` Activity entry that is not the
 * person's own. `null` while that entry hasn't arrived (the answer to a refused save comes before the pull).
 */
function useOtherEditor(issueId: string, selfId: string | null): string | null {
  return useQuery(`description-editor:${issueId}:${selfId}`, (query) => {
    let newest: { at: string; actor: string } | null = null;
    for (const eventId of query.ids('activityByIssue', issueId)) {
      const event = query.row('activity_event', eventId);
      if (event?.kind !== 'description_changed' || event.actor_id === selfId) continue;
      if (!newest || event.created_at > newest.at) newest = { at: event.created_at, actor: event.actor_id };
    }
    if (!newest) return null;
    const user = query.row('user', newest.actor);
    return user?.name ?? user?.email ?? null;
  });
}

/**
 * The conflict notice of a description (ADR 0002, Conflicts; accessibility.md): "Ana changed this description while you
 * were editing. Your version is kept as a draft." with Compare, Use mine and Discard. The draft is the person's text;
 * nothing here sends it until they press Use mine, which queues it against the version they can see now.
 *
 * Compare and Use mine wait until the other person's text is in the copy (`currentVersion` has reached the version
 * the server refused with), so nobody chooses against text they haven't seen. Discard never waits.
 */
export function IssueDescriptionConflict({ issueId, ...props }: Props) {
  const selfId = useSyncIdentity()?.userId ?? null;
  const editor = useOtherEditor(issueId, selfId);
  return <TextConflict id={issueId} editor={editor} subject="description" {...props} />;
}

/** The same notice for a document's text (#710), with `subject` for what was changed. */
export function TextConflict({
  id,
  editor,
  subject,
  current,
  currentVersion,
  draft,
  canEdit,
}: Omit<Props, 'issueId'> & { id: string; editor: string | null; subject: 'description' | 'document' }) {
  const engine = useSyncEngine();
  // Not `canEdit`: that is off in an archived project, where discarding (local only) is the one way out of a draft.
  const { canEdit: canDiscard } = useConnectionGuard();
  const [comparing, setComparing] = useState(false);
  const messageId = useId();
  const comparisonId = useId();
  const ready = currentVersion >= (draft.server_version ?? 0);

  const keepMine = async () => {
    if (!engine) return;
    try {
      await engine.sendDraft(id, currentVersion);
    } catch (error) {
      safeReportError(error);
      toast('Couldn’t save your change.', { kind: 'rollback' });
    }
  };

  const discard = () => {
    engine?.discardDraft(id).catch((error: unknown) => {
      safeReportError(error);
      toast('Couldn’t discard the draft.', { kind: 'rollback' });
    });
  };

  return (
    <section
      aria-labelledby={messageId}
      className="mb-3 flex flex-col rounded-xl bg-row px-4 py-3 forced-colors:border"
    >
      <p id={messageId} className="mb-3 text-body text-text-primary">
        {editor ?? 'Someone'} changed this {subject} while you were editing. Your version is kept as a draft.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button
          size="small"
          aria-expanded={comparing}
          aria-controls={comparisonId}
          disabled={!ready}
          onClick={() => setComparing((open) => !open)}
        >
          Compare
        </Button>
        <Button size="small" variant="primary" disabled={!ready || !canEdit} onClick={() => void keepMine()}>
          Use mine
        </Button>
        <Button size="small" variant="text" disabled={!canDiscard} onClick={discard}>
          Discard
        </Button>
      </div>
      <Appear>
        {comparing && ready && (
          <div className="motion-fold">
            <Comparison id={comparisonId} subject={subject} current={current} mine={draft.text} />
          </div>
        )}
      </Appear>
    </section>
  );
}

const marks = { same: ' ', removed: '−', added: '+' } as const;
const kindNames = (subject: string) =>
  ({ same: '', removed: `Only in the current ${subject}: `, added: 'Only in your draft: ' }) as const;
const tones = {
  same: 'text-text-secondary',
  removed: 'bg-surface-hover text-text-secondary',
  added: 'bg-surface-selected text-text-primary',
} as const;

/** The two texts line by line: what only the current one has (−) and what only the draft has (+). */
function Comparison({ id, subject, current, mine }: { id: string; subject: string; current: string; mine: string }) {
  const lines = diffLines(current, mine);
  const same = lines.every((line) => line.kind === 'same');
  return (
    <div id={id} className="mt-3 max-h-120 overflow-y-auto rounded-lg bg-surface-panel py-2 forced-colors:border">
      {same ? (
        <p className="px-3 py-1 text-body text-text-secondary">No differences.</p>
      ) : (
        <ul className="font-mono text-small">
          {lines.map((line, index) => (
            // The diff is rebuilt whole and never reordered, so the position is the line's identity.
            // biome-ignore lint/suspicious/noArrayIndexKey: see above
            <li key={index} className={`flex gap-2 whitespace-pre-wrap px-3 ${tones[line.kind]}`}>
              <span aria-hidden>{marks[line.kind]}</span>
              <span className="min-w-0 break-words">
                {line.kind !== 'same' && <span className="sr-only">{kindNames(subject)[line.kind]}</span>}
                {line.text === '' ? ' ' : line.text}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

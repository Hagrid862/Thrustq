'use client';

import { TagGroup } from '@lurtia/lurt';
import { IconMoodPlus } from '@tabler/icons-react';
import { COMMON_REACTIONS, isEmoji, type SyncRow } from '@thrustq/shared';
import { useState } from 'react';
import { cx } from '../lib/cx';
import { useIssueArchived } from '../lib/issue/use-archived';
import { useIssueMutate } from '../lib/issue/use-issue-mutation';
import { uuid7 } from '../lib/local-db/uuid7';
import { selectCommentAuthor, useQuery, useReactionGroups } from '../lib/store';
import { useCanEdit, useSyncIdentity } from '../lib/sync/provider';
import { Appear } from './appear';
import { OnFirstPress } from './on-first-press';
import { Popover } from './popover';
import { TextInput } from './text-input';
import { Tooltip } from './tooltip';

/** What reactions of an issue are on: a comment, or without one the issue's description. */
type Target = { issueId: string; commentId: string | null };

/** Adds or takes off the person's own emoji. */
type React = { add: (emoji: string) => void; remove: (emoji: string) => void };

/** Both work offline: `reaction.add` and `reaction.remove`. */
function useReact({ issueId, commentId }: Target): React {
  const mutate = useIssueMutate();
  const on = { issue_id: issueId, ...(commentId !== null && { comment_id: commentId }) };
  return {
    add: (emoji) => void mutate('reaction.add', { id: uuid7(), ...on, emoji }),
    remove: (emoji) => void mutate('reaction.remove', { ...on, emoji }),
  };
}

/** What reactions of a document (#710) are on: the document itself, or a comment on it. Each holds its own. */
type DocumentTarget = { documentId: string } | { commentId: string };

function useDocumentReact(target: DocumentTarget): React {
  const mutate = useIssueMutate();
  const set = (emoji: string, reacted: boolean) =>
    void ('documentId' in target
      ? mutate('document.react', { document_id: target.documentId, emoji, reacted })
      : mutate('document_comment.react', { document_comment_id: target.commentId, emoji, reacted }));
  return { add: (emoji) => set(emoji, true), remove: (emoji) => set(emoji, false) };
}
/** The button that opens the emoji to react with: a few common ones, and a field that takes any other. */
export function ReactionPicker({ issueId, commentId }: Target) {
  return <Picker react={useReact({ issueId, commentId })} />;
}

export function DocumentReactionPicker({ commentId }: { commentId: string }) {
  return <Picker react={useDocumentReact({ commentId })} />;
}

function Picker({ react }: { react: React }) {
  const [open, setOpen] = useState(false);
  const [other, setOther] = useState('');
  const [refused, setRefused] = useState(false);

  const show = (next: boolean) => {
    setOpen(next);
    setOther('');
    setRefused(false);
  };
  const pick = (emoji: string) => {
    react.add(emoji);
    show(false);
  };

  return (
    <OnFirstPress icon={IconMoodPlus} label="Add reaction" popup="dialog">
      {(trigger) => (
        <Popover
          label="Add reaction"
          open={open}
          onOpenChange={show}
          className="flex w-50 flex-col gap-2 p-2"
          trigger={trigger}
        >
          <div className="grid grid-cols-4 gap-1">
            {COMMON_REACTIONS.map((emoji) => (
              <button
                key={emoji}
                type="button"
                aria-label={`React with ${emoji}`}
                onClick={() => pick(emoji)}
                className="touch-target flex size-10 items-center justify-center rounded-lg text-body motion-state hover:bg-surface-overlay-hover focus-visible:outline-1 focus-visible:outline-accent-focus focus-visible:outline-solid"
              >
                {emoji}
              </button>
            ))}
          </div>
          <TextInput
            aria-label="Another emoji"
            placeholder="Another emoji"
            value={other}
            onChange={(event) => {
              setOther(event.target.value);
              setRefused(false);
            }}
            onKeyDown={(event) => {
              if (event.key !== 'Enter') return;
              event.preventDefault();
              const emoji = other.trim();
              if (isEmoji(emoji)) pick(emoji);
              else setRefused(true);
            }}
          />
          <Appear>
            {refused && (
              <div className="motion-fold">
                <p role="alert" className="m-0 text-small text-text-secondary">
                  Type or paste one emoji.
                </p>
              </div>
            )}
          </Appear>
        </Popover>
      )}
    </OnFirstPress>
  );
}

type RowProps = {
  /** The person may react: the project isn't archived. */
  open: boolean;
  /** The add button is there also when nobody reacted yet (the description; a comment has it in its header). */
  offer?: boolean;
  className?: string;
};

/**
 * The reactions under a comment or a description: one button per emoji with its count, pressed when it includes the
 * person's own, which a press takes off again. Who reacted is in the button's name and tooltip.
 */
export function Reactions({ issueId, commentId, ...props }: Target & RowProps) {
  const myId = useSyncIdentity()?.userId ?? null;
  const groups = useReactionGroups(commentId ?? issueId, myId);
  const react = useReact({ issueId, commentId });
  return <ReactionRow {...props} groups={groups} react={react} />;
}

/** The reactions a document or a comment on it holds, by emoji. `key` names whose they are. */
function useHeldGroups(key: string, reactions: SyncRow<'document'>['reactions']) {
  const myId = useSyncIdentity()?.userId ?? null;
  const given = reactions.map(({ emoji, user_id }) => `${emoji}${user_id}`).join();
  return useQuery(`document-reactions:${key}:${myId}:${given}`, (query) => {
    const byEmoji = new Map<string, { emoji: string; count: number; mine: boolean; names: string[] }>();
    for (const { emoji, user_id: userId } of reactions) {
      const group = byEmoji.get(emoji) ?? { emoji, count: 0, mine: false, names: [] };
      group.count += 1;
      group.mine ||= userId === myId;
      group.names.push(selectCommentAuthor(query, userId)?.name ?? 'Unknown member');
      byEmoji.set(emoji, group);
    }
    return [...byEmoji.values()];
  });
}

export function DocumentReactions({ comment, open }: { comment: SyncRow<'document_comment'>; open: boolean }) {
  const react = useDocumentReact({ commentId: comment.id });
  return <ReactionRow open={open} groups={useHeldGroups(comment.id, comment.reactions)} react={react} />;
}

/** The reactions on a document itself, with the button to add one. */
export function OwnDocumentReactions({ document, open }: { document: SyncRow<'document'>; open: boolean }) {
  const react = useDocumentReact({ documentId: document.id });
  const groups = useHeldGroups(document.id, document.reactions);
  return <ReactionRow open={open} offer className="px-2" groups={groups} react={react} />;
}

/** A pill of one emoji, as in Lurt's reactions. */
const pillClass =
  'touch-target flex h-6.5 shrink-0 items-center gap-1 rounded-control border border-transparent ps-[7px] pe-[9px] text-small tabular-nums outline-hidden motion-state focus-visible:shadow-focus-accent forced-colors:outline-1 forced-colors:outline-solid';

/** One button per emoji of `groups`, and the one that adds another. Whoever renders it says what a press sends. */
export function ReactionRow({
  groups,
  react,
  open,
  offer = false,
  className,
}: RowProps & {
  groups: readonly { emoji: string; count: number; mine: boolean; names: readonly string[] }[];
  react: React;
}) {
  const writable = useCanEdit() && open;
  return (
    <Appear>
      {groups.length > 0 || (offer && writable) ? (
        // The row opens its height with its first reaction and folds with its last one.
        <div className={cx('motion-reflow [--reflow-slide:0px]', className)}>
          {/* A pill that is added fades in, one taken off fades out, and the others glide to their places. */}
          <TagGroup role="group" aria-label="Reactions" className="gap-1">
            {groups.map(({ emoji, count, mine, names }) => {
              const who = new Intl.ListFormat('en').format(names);
              return (
                <Tooltip key={emoji} label={who}>
                  <button
                    type="button"
                    aria-pressed={mine}
                    aria-disabled={!writable || undefined}
                    aria-label={`${emoji} ${count}: ${who}`}
                    onClick={() => {
                      if (!writable) return;
                      if (mine) react.remove(emoji);
                      else react.add(emoji);
                    }}
                    className={cx(
                      pillClass,
                      mine
                        ? 'bg-accent-soft text-accent forced-colors:bg-[Highlight] forced-colors:text-[HighlightText] forced-colors:forced-color-adjust-none'
                        : 'bg-row text-text-muted',
                      writable && (mine ? 'hover:bg-accent-soft-hover' : 'hover:bg-row-hover hover:text-text'),
                    )}
                  >
                    <span aria-hidden>{emoji}</span>
                    <span aria-hidden>{count}</span>
                  </button>
                </Tooltip>
              );
            })}
            {writable && <Picker key="add" react={react} />}
          </TagGroup>
        </div>
      ) : null}
    </Appear>
  );
}

/** The reactions on an issue's description, with the button to add one. */
export function DescriptionReactions({ issueId }: { issueId: string }) {
  return <Reactions issueId={issueId} commentId={null} open={!useIssueArchived(issueId)} offer className="mb-2" />;
}

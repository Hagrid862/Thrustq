'use client';

import { IconMoodPlus } from '@tabler/icons-react';
import { COMMON_REACTIONS, isEmoji } from '@thrustq/shared';
import { useState } from 'react';
import { cx } from '../lib/cx';
import { useIssueArchived } from '../lib/issue/use-archived';
import { useIssueMutate } from '../lib/issue/use-issue-mutation';
import { uuid7 } from '../lib/local-db/uuid7';
import { type ReactionGroup, useReactionGroups } from '../lib/store';
import { useCanEdit, useSyncIdentity } from '../lib/sync/provider';
import { OnFirstPress } from './on-first-press';
import { Popover } from './popover';
import { TextInput } from './text-input';
import { Tooltip } from './tooltip';

/** What reactions are on: a comment, or without one the issue's description. */
type Target = { issueId: string; commentId: string | null };

/** Adds or takes off the person's own emoji. Both work offline: `reaction.add` and `reaction.remove`. */
function useReact({ issueId, commentId }: Target) {
  const mutate = useIssueMutate();
  const on = { issue_id: issueId, ...(commentId !== null && { comment_id: commentId }) };
  return {
    add: (emoji: string) => void mutate('reaction.add', { id: uuid7(), ...on, emoji }),
    remove: (emoji: string) => void mutate('reaction.remove', { ...on, emoji }),
  };
}

export function ReactionPicker({ issueId, commentId }: Target) {
  return <ReactionPickerButton onPick={useReact({ issueId, commentId }).add} />;
}

/** The button that opens the emoji to react with: a few common ones, and a field that takes any other. */
export function ReactionPickerButton({ onPick }: { onPick: (emoji: string) => void }) {
  const [open, setOpen] = useState(false);
  const [other, setOther] = useState('');
  const [refused, setRefused] = useState(false);

  const show = (next: boolean) => {
    setOpen(next);
    setOther('');
    setRefused(false);
  };
  const pick = (emoji: string) => {
    onPick(emoji);
    show(false);
  };

  return (
    <OnFirstPress icon={IconMoodPlus} label="Add reaction" popup="dialog">
      {(trigger) => (
        <Popover
          label="Add reaction"
          open={open}
          onOpenChange={show}
          className="flex w-200 flex-col gap-8 p-8"
          trigger={trigger}
        >
          <div className="grid grid-cols-4 gap-4">
            {COMMON_REACTIONS.map((emoji) => (
              <button
                key={emoji}
                type="button"
                aria-label={`React with ${emoji}`}
                onClick={() => pick(emoji)}
                className="touch-target flex size-button items-center justify-center rounded-6 text-body hover:bg-surface-overlay-hover focus-visible:outline-1 focus-visible:outline-accent-focus focus-visible:outline-solid"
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
          {refused && (
            <p role="alert" className="m-0 text-small text-text-secondary">
              Type or paste one emoji.
            </p>
          )}
        </Popover>
      )}
    </OnFirstPress>
  );
}

type Props = Target & {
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
export function Reactions({ issueId, commentId, open, offer = false, className }: Props) {
  const myId = useSyncIdentity()?.userId ?? null;
  const groups = useReactionGroups(commentId ?? issueId, myId);
  const writable = useCanEdit() && open;
  const react = useReact({ issueId, commentId });
  return (
    <ReactionList
      groups={groups}
      writable={writable}
      onAdd={react.add}
      onRemove={react.remove}
      offer={offer}
      className={className}
    />
  );
}

/** One button per emoji of `groups`, and the one that adds another. Whoever renders it says what a press sends. */
export function ReactionList({
  groups,
  writable,
  onAdd,
  onRemove,
  offer = false,
  className,
}: {
  groups: readonly ReactionGroup[];
  writable: boolean;
  onAdd: (emoji: string) => void;
  onRemove: (emoji: string) => void;
  offer?: boolean;
  className?: string;
}) {
  if (groups.length === 0 && !(offer && writable)) return null;

  return (
    <div className={cx('flex flex-wrap items-center gap-4', className)}>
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
                if (mine) onRemove(emoji);
                else onAdd(emoji);
              }}
              className={cx(
                'touch-target flex h-24 items-center gap-4 rounded-6 border px-6 text-small tabular-nums',
                mine
                  ? 'border-accent-focus bg-surface-selected text-text-primary'
                  : 'border-border-default text-text-secondary',
                writable && !mine && 'hover:bg-surface-hover',
              )}
            >
              <span aria-hidden>{emoji}</span>
              <span aria-hidden>{count}</span>
            </button>
          </Tooltip>
        );
      })}
      {writable && <ReactionPickerButton onPick={onAdd} />}
    </div>
  );
}

/** The reactions on an issue's description, with the button to add one. */
export function DescriptionReactions({ issueId }: { issueId: string }) {
  return <Reactions issueId={issueId} commentId={null} open={!useIssueArchived(issueId)} offer className="mb-8" />;
}

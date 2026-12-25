'use client';

import type { DisplayOptions } from '@thrustq/shared';
import { type Dispatch, type SetStateAction, useEffect, useState } from 'react';
import { columnKeyIn, type MovableGrouping, movePatch, moveRefusal, sendMove } from '../lib/board/drag';
import { hiddenByFilter, type Lift, liftedChange, liftSays, stepTarget } from '../lib/board/keyboard-drag';
import { type DisplayGroup, issueOfItemKey, selectGroupName } from '../lib/display/groups';
import { filterContext } from '../lib/filters/clock';
import type { IssueFilters } from '../lib/filters/model';
import { issueKey } from '../lib/issue/issue-key';
import type { IssueMutation } from '../lib/issue/use-issue-mutation';
import { useEscape, useShortcut } from '../lib/shortcuts/hooks';
import { useIssue, useStore } from '../lib/store';
import { Query } from '../lib/store/query';
import { toast } from '../lib/toast';

type Options = {
  /** The card picked up, if any: the board owns it, because the selection's keys depend on it. */
  lift: Lift | null;
  setLift: Dispatch<SetStateAction<Lift | null>>;
  /** The keyboard-selected card's item key, which `Space` picks up. */
  selectedId: string | null;
  /** The columns on the board, in their order, and what they stand for. */
  columns: readonly DisplayGroup[];
  grouping: MovableGrouping;
  /** The board's ordering, which the answer to `↑` `↓` names. */
  orderBy: DisplayOptions['order_by'];
  canEdit: boolean;
  mutate: IssueMutation['mutate'];
  /** The filters the board is under (#198): a drop the filter hides is said so. */
  filters?: IssueFilters;
};

/**
 * The keyboard drag of the board (#191, accessibility.md "Board"): `Space` picks the selected card up, `←` `→` move
 * the column it would land in, `Space` drops it (the same mutation as a pointer drop: the status, or what the board is
 * grouped by) and `Esc` puts it back. The arrows are the selection's keys while nothing is picked up and these while it
 * is, so the board turns the selection off meanwhile. Every step is said in a polite live region, which this returns
 * the text of.
 *
 * A drop into a column the active filter leaves out says "hidden by the filter": the card leaves the board, so the
 * announcement is the only place the person learns where it went.
 *
 * Holding a card over the column it is in, or dropping a card a pull moved there meanwhile, saves nothing. A card
 * that leaves the board while it is up (deleted, or the project no longer visible) puts itself down.
 */
export function useKeyboardDrag({
  lift,
  setLift,
  selectedId,
  columns,
  grouping,
  orderBy,
  canEdit,
  mutate,
  filters,
}: Options) {
  const store = useStore();
  const [announcement, say] = useState('');
  const lifted = useIssue(lift?.issueId ?? null);
  const nameOf = (key: string) => {
    const column = columns.find((group) => group.key === key);
    return column ? selectGroupName(new Query(store), column) : '';
  };
  /** The name of the column the card is in now. */
  const nameNow = () => (lifted ? nameOf(columnKeyIn(columns, lifted, grouping)) : '');

  // biome-ignore lint/correctness/useExhaustiveDependencies: `nameNow` is read once, as the card is put down
  useEffect(() => {
    if (!lift || (lifted && canEdit)) return;
    setLift(null);
    say(lifted ? liftSays.canceled(lift.key, nameNow()) : liftSays.gone(lift.key));
  }, [lift, lifted, canEdit, setLift]);

  const drop = (current: Lift) => {
    setLift(null);
    if (!lifted) return;
    const target = liftedChange(current, columnKeyIn(columns, lifted, grouping));
    const column = columns.find((group) => group.key === target);
    if (!column) {
      say(liftSays.stays(current.key, nameNow()));
      return;
    }
    const query = new Query(store);
    const refusal = moveRefusal(query, current.issueId, column);
    if (refusal !== null) {
      toast(refusal);
      say(liftSays.stays(current.key, nameNow()));
      return;
    }
    sendMove(mutate, current.issueId, column);
    // A card the filter leaves out in its new column drops off the board: the person hears where it went and why it's gone.
    const labelIds = () =>
      store.groupIds('labelsByIssue', lifted.id).flatMap((linkId) => store.row('issue_label', linkId)?.label_id ?? []);
    const hidden = hiddenByFilter(lifted, movePatch(column), filters, labelIds, filterContext(query));
    say((hidden ? liftSays.movedHidden : liftSays.moved)(current.key, nameOf(column.key)));
  };

  const toggle = () => {
    if (lift) {
      drop(lift);
      return;
    }
    const issue = selectedId ? store.row('issue', issueOfItemKey(selectedId)) : undefined;
    if (!issue) return false;
    // The ID the announcements read out: the issue's own project's prefix (a cycle's board spans projects).
    const project = store.row('project', issue.project_id);
    if (!project) return false;
    const key = issueKey(project.prefix, issue);
    setLift({ issueId: issue.id, key, target: columnKeyIn(columns, issue, grouping) });
    say(liftSays.pickedUp(key, grouping));
  };

  const step = (direction: 'left' | 'right') => () => {
    if (!lift) return false;
    const keys = columns.map((column) => column.key);
    const target = stepTarget(keys, lift.target, direction);
    setLift({ ...lift, target });
    say(target === lift.target ? liftSays.edge(nameOf(target), grouping) : liftSays.over(nameOf(target)));
  };

  const cancel = () => {
    if (!lift) return false;
    setLift(null);
    say(liftSays.canceled(lift.key, nameNow()));
  };

  const carrying = lift !== null;
  const sayOrder = () => say(liftSays.order(grouping, orderBy === 'priority'));
  useShortcut('board.lift', toggle, { enabled: canEdit && (carrying || selectedId !== null) });
  useShortcut('board.left', step('left'), { enabled: carrying });
  useShortcut('board.right', step('right'), { enabled: carrying });
  // Up and down have no meaning in a column that sorts itself; they say so rather than do nothing.
  useShortcut('board.up', sayOrder, { enabled: carrying });
  useShortcut('board.down', sayOrder, { enabled: carrying });
  useEscape(cancel, { enabled: carrying });

  return { announcement };
}

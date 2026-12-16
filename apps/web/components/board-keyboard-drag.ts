'use client';

import type { IssueStatus } from '@thrustq/shared';
import { type Dispatch, type SetStateAction, useEffect, useState } from 'react';
import { hiddenByFilter, type Lift, liftedChange, liftSays, stepTarget } from '../lib/board/keyboard-drag';
import { filterContext } from '../lib/filters/clock';
import type { IssueFilters } from '../lib/filters/model';
import { issueKey } from '../lib/issue/issue-key';
import type { IssueMutation } from '../lib/issue/use-issue-mutation';
import { useEscape, useShortcut } from '../lib/shortcuts/hooks';
import { useIssue, useStore } from '../lib/store';
import { Query } from '../lib/store/query';
import { statusNames } from './status-icon';

type Options = {
  /** The card picked up, if any: the board owns it, because the selection's keys depend on it. */
  lift: Lift | null;
  setLift: Dispatch<SetStateAction<Lift | null>>;
  /** The keyboard-selected card, which `Space` picks up. */
  selectedId: string | null;
  canEdit: boolean;
  mutate: IssueMutation['mutate'];
  /** The filters the board is under (#198): a drop the filter hides is said so. */
  filters?: IssueFilters;
};

/**
 * The keyboard drag of the board (#191, accessibility.md "Board"): `Space` picks the selected card up, `←` `→` move
 * the status it would land in, `Space` drops it (`issue.set_status`, as the status picker and a pointer drop do) and
 * `Esc` puts it back. The arrows are the selection's keys while nothing is picked up and these while it is, so the
 * board turns the selection off meanwhile. Every step is said in a polite live region, which this returns the text of.
 *
 * A drop into a status the active filter leaves out says "hidden by the filter": the card leaves the board, so the
 * announcement is the only place the person learns where it went.
 *
 * Holding a card over the status it already has, or dropping a card a pull moved there meanwhile, saves nothing. A card
 * that leaves the board while it is up (deleted, or the project no longer visible) puts itself down.
 */
export function useKeyboardDrag({ lift, setLift, selectedId, canEdit, mutate, filters }: Options) {
  const store = useStore();
  const [announcement, say] = useState('');
  const lifted = useIssue(lift?.issueId ?? null);
  const stay = (status: IssueStatus, key: string) => liftSays.stays(key, statusNames[status]);

  useEffect(() => {
    if (!lift || (lifted && canEdit)) return;
    setLift(null);
    say(lifted ? liftSays.canceled(lift.key, statusNames[lifted.status]) : liftSays.gone(lift.key));
  }, [lift, lifted, canEdit, setLift]);

  const drop = (current: Lift) => {
    setLift(null);
    if (!lifted) return;
    const status = liftedChange(current, lifted.status);
    if (status === null) {
      say(stay(lifted.status, current.key));
      return;
    }
    void mutate('issue.set_status', { issue_id: current.issueId, status });
    // A card the filter leaves out in its new status drops off the board: the person hears where it went and why it's gone.
    const labelIds = () =>
      store.groupIds('labelsByIssue', lifted.id).flatMap((linkId) => store.row('issue_label', linkId)?.label_id ?? []);
    const hidden = hiddenByFilter(lifted, status, filters, labelIds, filterContext(new Query(store)));
    say((hidden ? liftSays.movedHidden : liftSays.moved)(current.key, statusNames[status]));
  };

  const toggle = () => {
    if (lift) {
      drop(lift);
      return;
    }
    const issue = selectedId ? store.row('issue', selectedId) : undefined;
    if (!issue) return false;
    // The ID the announcements read out: the issue's own project's prefix (a cycle's board spans projects).
    const project = store.row('project', issue.project_id);
    if (!project) return false;
    const key = issueKey(project.prefix, issue);
    setLift({ issueId: issue.id, key, target: issue.status });
    say(liftSays.pickedUp(key));
  };

  const step = (direction: 'left' | 'right') => () => {
    if (!lift) return false;
    const target = stepTarget(lift.target, direction);
    setLift({ ...lift, target });
    say(target === lift.target ? liftSays.edge(statusNames[target]) : liftSays.over(statusNames[target]));
  };

  const cancel = () => {
    if (!lift) return false;
    setLift(null);
    say(liftSays.canceled(lift.key, statusNames[lifted?.status ?? lift.target]));
  };

  const carrying = lift !== null;
  useShortcut('board.lift', toggle, { enabled: canEdit && (carrying || selectedId !== null) });
  useShortcut('board.left', step('left'), { enabled: carrying });
  useShortcut('board.right', step('right'), { enabled: carrying });
  // Up and down have no meaning in a column that sorts itself; they say so rather than do nothing.
  useShortcut('board.up', () => say(liftSays.order), { enabled: carrying });
  useShortcut('board.down', () => say(liftSays.order), { enabled: carrying });
  useEscape(cancel, { enabled: carrying });

  return { announcement };
}

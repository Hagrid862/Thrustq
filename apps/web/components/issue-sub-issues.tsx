'use client';

import { IconPlus, IconSubtask } from '@tabler/icons-react';
import { hasIssueNumber, ISSUE_TITLE_MAX_LENGTH, type SyncRow } from '@thrustq/shared';
import Link from 'next/link';
import { type KeyboardEvent, useEffect, useId, useRef, useState } from 'react';
import { cx } from '../lib/cx';
import { titleProblem } from '../lib/issue/create-issue';
import { issueKey } from '../lib/issue/issue-key';
import { canHaveSubIssues, progressLabel, progressText, subIssueArgs } from '../lib/issue/sub-issues';
import { useIssueMutation } from '../lib/issue/use-issue-mutation';
import { uuid7 } from '../lib/local-db/uuid7';
import { routes } from '../lib/routes';
import { useIssue, useRow, useSubIssueIds, useSubIssueProgress } from '../lib/store';
import { toast } from '../lib/toast';
import { Appear } from './appear';
import { Button } from './button';
import { useOpenCommandStep } from './command-menu-provider';
import { CountPill } from './count-pill';
import { FoldList } from './fold-list';
import { BlockHeader, blockRowClass } from './issue-block';
import { useParentSteps } from './issue-parent-commands';
import { IssueStatusIcon } from './issue-status-icon';

type Props = {
  issue: Pick<SyncRow<'issue'>, 'id' | 'project_id' | 'parent_id'>;
  /** The workspace slug of the address the rows link to. */
  workspace: string;
};

/**
 * The sub-issues block of the issue view (components.md `issue/sub-issues`, F9): under the description, the header
 * bar "Sub-issues" with the progress ("1/3", done of total) and a small text "Add sub-issue" button, then a row per
 * sub-issue: status, ID and title, the whole row a link. Same project, one level: a sub-issue has no block of its own
 * (it shows its parent instead, `IssueParentLink`). With no sub-issues only the button shows.
 *
 * "Add sub-issue" opens a title field right in the block: `Enter` creates (`issue.create` with the parent, as quick
 * create does: one field, one key, no dialog), the field stays for the next one, `Esc` or leaving it empty closes it.
 * The sub-issue is in the list before the server answers, offline too. A project that is archived takes none.
 */
export function IssueSubIssues({ issue, workspace }: Props) {
  const ids = useSubIssueIds(issue.id);
  const progress = useSubIssueProgress(issue.id);
  const project = useRow('project', issue.project_id);
  const { canEdit } = useIssueMutation();
  const [adding, setAdding] = useState(false);
  // Each opening is a form of its own, also while the one before is still folding away.
  const [opened, setOpened] = useState(0);
  const headingId = useId();
  const addButton = useRef<HTMLButtonElement>(null);
  const openStep = useOpenCommandStep();
  const addExisting = useParentSteps(issue.id)?.addExisting ?? null;
  const refocus = useRef(false);
  const archived = project?.archived_at != null;
  const mayAdd = canHaveSubIssues(issue) && !archived;

  // `Esc` in the field returns to the button that opened it, once the button is back in the page.
  useEffect(() => {
    if (adding || !refocus.current) return;
    refocus.current = false;
    addButton.current?.focus();
  }, [adding]);

  if (!canHaveSubIssues(issue)) return null;
  if (ids.length === 0 && !adding && !mayAdd) return null;

  // "Add existing issue…" continues in the command menu, in its issue picker (#451). The menu gives focus back to the
  // button that opened it. Without a command menu around (a test of the block alone) there is no such button.
  const add = (
    <>
      <Button
        ref={addButton}
        variant="text"
        size="small"
        icon={IconPlus}
        aria-disabled={!canEdit ? true : undefined}
        onClick={() => {
          setOpened((count) => count + 1);
          setAdding(true);
        }}
      >
        Add sub-issue
      </Button>
      {openStep && (
        <Button
          variant="text"
          size="small"
          icon={IconSubtask}
          aria-disabled={addExisting ? undefined : true}
          onClick={() => addExisting && openStep(addExisting())}
        >
          Add existing issue…
        </Button>
      )}
    </>
  );

  // Nothing yet: just the small buttons under the description (prototype), still a region for the form that opens.
  const empty = ids.length === 0 && !adding;

  // One tree for both, so the buttons stay the same nodes when the first sub-issue arrives: "Add existing issue…"
  // gets focus back from the command menu, and a replaced button would drop it (WCAG 2.4.3).
  return (
    <section
      aria-label={empty ? 'Sub-issues' : undefined}
      aria-labelledby={empty ? undefined : headingId}
      className="mt-4 flex flex-col"
    >
      <BlockHeader
        id={headingId}
        title={empty ? undefined : 'Sub-issues'}
        count={
          !empty &&
          progress.total > 0 && (
            <>
              <CountPill>
                <span aria-hidden>{progressText(progress)}</span>
              </CountPill>
              <span className="sr-only">{progressLabel(progress)}</span>
            </>
          )
        }
      >
        <Appear>
          {mayAdd && !adding && (
            <span
              className={cx('flex flex-wrap items-center gap-x-1 gap-y-4 motion-fade', !empty && 'ml-auto justify-end')}
            >
              {add}
            </span>
          )}
        </Appear>
      </BlockHeader>
      <FoldList items={ids} keyOf={(id) => id}>
        {(id) => (
          <div className="pt-0.5">
            <SubIssueRow issueId={id} workspace={workspace} />
          </div>
        )}
      </FoldList>
      <Appear>
        {adding && mayAdd && (
          <div className="motion-fold">
            <div className="pt-0.5">
              <AddSubIssue
                key={opened}
                parent={issue}
                onClose={(escaped) => {
                  refocus.current = escaped;
                  setAdding(false);
                }}
              />
            </div>
          </div>
        )}
      </Appear>
    </section>
  );
}

/**
 * `issue/sub-issue`: 32 px, the status icon, the ID in `text/tertiary` and the title, which truncates. The row is one
 * link (to the UUID until the server has numbered the issue, like the list); hover `surface/hover`, focus an inset
 * 2 px ring. The link's name reads the status, the ID and the title (accessibility.md).
 */
function SubIssueRow({ issueId, workspace }: { issueId: string; workspace: string }) {
  const current = useIssue(issueId);
  // A deleted sub-issue is gone from the store at once; the row keeps it to fold away with its text.
  const [kept, setKept] = useState(current);
  if (current && current !== kept) setKept(current);
  const issue = current ?? kept;
  const project = useRow('project', issue?.project_id);
  if (!issue || !project) return null;
  const key = issueKey(project.prefix, issue);
  return (
    <Link
      href={routes.issue(workspace, hasIssueNumber(issue) ? key : issue.id)}
      className={cx(
        blockRowClass,
        'outline-none -outline-offset-2 motion-state hover:bg-surface-hover',
        'focus-visible:outline-2 focus-visible:outline-accent-focus',
      )}
    >
      <IssueStatusIcon issue={issue} />
      <span className="min-w-col-id shrink-0 whitespace-nowrap text-small text-text-tertiary tabular-nums">{key}</span>
      <span className="min-w-0 flex-1 truncate text-text-primary">{issue.title}</span>
    </Link>
  );
}

/** The title field that "Add sub-issue" opens. */
function AddSubIssue({
  parent,
  onClose,
}: {
  parent: Pick<SyncRow<'issue'>, 'id' | 'project_id'>;
  onClose: (escaped: boolean) => void;
}) {
  const { canEdit, mutate } = useIssueMutation();
  const [title, setTitle] = useState('');
  const sending = useRef(false);
  const closing = useRef(false);

  const close = (escaped: boolean) => {
    if (closing.current) return;
    closing.current = true;
    onClose(escaped);
  };

  const submit = async () => {
    if (sending.current) return;
    const problem = titleProblem(title);
    if (problem === 'long') {
      toast(`Use ${ISSUE_TITLE_MAX_LENGTH} characters or fewer in the title.`);
      return;
    }
    if (problem !== null || !canEdit) return;
    sending.current = true;
    const submitted = title;
    try {
      const handle = await mutate('issue.create', subIssueArgs(parent, submitted, uuid7()));
      // Nothing was queued (a toast said why): the text stays for another try. Text typed meanwhile is kept.
      if (handle) setTitle((current) => (current === submitted ? '' : current));
    } finally {
      sending.current = false;
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    const native = event.nativeEvent;
    if (native.isComposing || native.keyCode === 229) return;
    if (event.key === 'Enter') {
      event.preventDefault();
      void submit();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close(true);
    }
  };

  return (
    <div
      className={cx(
        blockRowClass,
        'focus-within:outline-2 focus-within:-outline-offset-2 focus-within:outline-accent-focus',
      )}
    >
      <input
        // biome-ignore lint/a11y/noAutofocus: the person pressed "Add sub-issue" to type here.
        autoFocus
        aria-label="Sub-issue title"
        placeholder="Sub-issue title"
        autoComplete="off"
        value={title}
        onChange={(event) => setTitle(event.target.value)}
        onKeyDown={onKeyDown}
        // Leaving the field empty is leaving the form; text that was typed stays until `Esc`.
        onBlur={() => title.trim() === '' && close(false)}
        className="min-w-0 flex-1 bg-transparent text-body text-text-primary outline-none placeholder:text-text-tertiary"
      />
    </div>
  );
}

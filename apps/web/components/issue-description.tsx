'use client';

import { IconPaperclip } from '@tabler/icons-react';
import { isTypingIssueKey, MARKDOWN_MAX_LENGTH, type SyncRow } from '@thrustq/shared';
import { type FocusEvent, type MouseEvent, useCallback, useEffect, useRef, useState } from 'react';
import { carriesFiles } from '../lib/attachment/insert';
import { useAttach } from '../lib/attachment/use-attach';
import { cx } from '../lib/cx';
import { useFindIssues } from '../lib/editor/issue-options';
import { useIssueArchived, useIssueEditing } from '../lib/issue/use-archived';
import { useDescriptionDraft } from '../lib/issue/use-description-draft';
import { safeReportError } from '../lib/report-error';
import { useSyncEngine } from '../lib/sync/provider';
import { HAND_OVER_EVENT } from '../lib/sync/upgrade';
import { useNotReady } from '../lib/sync/use-not-ready';
import { useAfterPress } from '../lib/use-after-press';
import { useIssueMentionPeople } from '../lib/use-mention-people';
import { IconButton } from './icon-button';
import { IssueDescriptionConflict } from './issue-description-conflict';
import { useParseAhead } from './markdown';
import { MarkdownEditor, type MarkdownEditorFiles } from './markdown-editor';
import { MentionMarkdown } from './mention-markdown';
import { NotReadyLine } from './not-ready-line';

type Props = { issue: Pick<SyncRow<'issue'>, 'id' | 'description' | 'description_version'> };

/**
 * What one stay in the field knows about the saves it made: the version the text was written against (the issue's
 * `description_version` when the person started, and one more for each save of theirs, which the server counts the
 * same way) and the text last handed over (to a save or to the draft), so the same text is not handed over twice. The
 * base is **not** read again from the store while typing: a pull may bring someone else's version meanwhile, and a save against it would silently replace
 * their text. Against the version the person started from, the server refuses such a save and the text becomes a draft.
 */
type Session = { base: number; saved: string };

/**
 * The description (components.md, `issue/description`; F9, F17): the Markdown body in `type/reading`, or the
 * placeholder "Add a description…" when it is empty. Click it (or Tab to "Edit description") and it becomes the
 * multi-line Markdown editor with no buttons and no helper line.
 *
 * It saves when focus leaves the field, on `⌘Enter`, after a second without typing, and when the page hides or goes:
 * `issue.set_description` with the version the text was written against, silently, also offline. `Esc` leaves the
 * field and keeps the text. Typing is never interrupted: the field holds its own text, and what a pull brings (the
 * issue's new description, a rolled-back save) shows only when the person is not in it.
 *
 * When the server refuses a save because someone else changed the description meanwhile, the text is kept as a draft
 * (`IssueDescriptionConflict`: Compare, Use mine, Discard). While a draft exists the field edits the draft and nothing
 * is sent, so a later save can never replace the other person's text. Drafts are shared between tabs: a field nobody
 * typed in follows the draft as another tab makes, edits or discards it, and only typed text is written into it. Text
 * two tabs typed without seeing each other's is kept both in the draft (`mergeDraftText`), never one over the other.
 *
 * A region with its own heading, so the headings inside the Markdown start at `h3`.
 */
export function IssueDescription({ issue }: Props) {
  const { canEdit, mutate } = useIssueEditing(issue.id);
  const notReady = useNotReady(useIssueArchived(issue.id));
  const engine = useSyncEngine();
  const draft = useDescriptionDraft(issue.id);
  const mentionPeople = useIssueMentionPeople(issue.id);
  const findIssues = useFindIssues();
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState('');
  useParseAhead(editing ? text : null);
  const field = useRef<HTMLTextAreaElement>(null);
  /** A key left the field: focus goes to the button that opens it again, not to the page. */
  const refocus = useRef(false);
  const opener = useRef<HTMLButtonElement>(null);
  const afterPress = useAfterPress();
  const attach = useAttach({ issueId: issue.id });
  const files = useRef<MarkdownEditorFiles>(null);
  const picker = useRef<HTMLInputElement>(null);
  /** Files chosen or dropped while the description was not being edited: added once the editor is there. */
  const [pending, setPending] = useState<readonly File[]>();
  /** A file is on its way: the editor stays, so there is a text for it to go into. */
  const uploading = useRef(false);
  const session = useRef<Session>({ base: issue.description_version, saved: issue.description });
  /** The newest state the handlers below read: they run from timers and listeners that outlive a render. */
  const live = useRef({ editing, text });
  live.current = { editing, text };

  const persist = useCallback(
    (next: string) => {
      const { base, saved } = session.current;
      // Only what was typed here: a field left as it was must not replace another tab's draft, or send one it discarded.
      if (next === saved) return;
      if (engine?.getDraft(issue.id)) {
        session.current = { base, saved: next };
        engine.editDraft(issue.id, next, saved).catch(safeReportError);
        return;
      }
      session.current = { base: base + 1, saved: next };
      const args = { issue_id: issue.id, description: next, base_version: base };
      // `saved` goes with it: what this text was typed on top of, in case the save ends in a draft.
      void mutate('issue.set_description', args, undefined, { over: saved }).then((handle) => {
        // Nothing was sent (no engine, or the queue write failed and said so): the text is not saved yet.
        if (handle === null && session.current.saved === next) session.current = { base, saved };
      });
    },
    [engine, issue.id, mutate],
  );

  // An ID still being typed isn't one yet: saved now, `WEB-1` on the way to `WEB-12` would relate `WEB-1` too (#776).
  // Leaving the field saves it, as `⌘Enter` and the page going away do.
  const persistIdle = (next: string) => {
    const caret = field.current?.selectionStart ?? next.length;
    if (!isTypingIssueKey(next, caret, session.current.saved)) persist(next);
  };

  const start = () => {
    if (!canEdit) return;
    refocus.current = false;
    const shown = engine?.getDraft(issue.id)?.text ?? issue.description;
    session.current = { base: issue.description_version, saved: shown };
    setText(shown);
    setEditing(true);
  };

  // The draft changed under an open field (another tab, or a refused save). A field still as it was handed over shows
  // what there is now, so typing goes on from it and doesn't replace text the person hasn't seen.
  const draftText = draft?.text;
  // biome-ignore lint/correctness/useExhaustiveDependencies: only a change of the draft moves the field, never a pull.
  useEffect(() => {
    if (!live.current.editing || live.current.text !== session.current.saved) return;
    const shown = draftText ?? issue.description;
    session.current = { base: issue.description_version, saved: shown };
    setText(shown);
  }, [draftText]);

  // In the field: focus it with the caret after the text.
  useEffect(() => {
    if (!editing) return;
    const element = field.current;
    if (!element) return;
    element.focus();
    element.setSelectionRange(element.value.length, element.value.length);
  }, [editing]);

  // After the effect above, so the caret is at the end of the text when they go in.
  useEffect(() => {
    if (!editing || !pending) return;
    files.current?.add(pending);
    setPending(undefined);
  }, [editing, pending]);

  // Out of the field by `⌘Enter` or `Esc`: without this the next `Tab` would start at "Skip to content".
  useEffect(() => {
    if (editing || !refocus.current) return;
    refocus.current = false;
    opener.current?.focus();
  }, [editing]);

  // The page hides or goes while the person is in the field: what they typed is handed over now, not lost with the
  // timer. The same when the description leaves the page (navigation), and before an upgrade closes the engine (#580).
  useEffect(() => {
    const flush = () => {
      if (live.current.editing) persist(live.current.text);
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') flush();
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', flush);
    window.addEventListener(HAND_OVER_EVENT, flush);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', flush);
      window.removeEventListener(HAND_OVER_EVENT, flush);
      flush();
    };
  }, [persist]);

  const leave = () => {
    notReady.leave();
    persist(live.current.text);
    // The window lost focus (another app, another tab): the field keeps its place for when the person is back.
    if (!document.hasFocus()) return;
    // The editor is taller than the text it gives way to: what a press is aimed at below stays where it is until then.
    afterPress(() => {
      if (document.activeElement !== field.current && !uploading.current) setEditing(false);
    });
  };

  const attachable = canEdit && !draft && attach !== undefined;

  const addFiles = (chosen: readonly File[]) => {
    if (!attachable || chosen.length === 0) return;
    if (editing) {
      files.current?.add(chosen);
      return;
    }
    start();
    setPending(chosen);
  };

  const onUploadingChange = (next: boolean) => {
    uploading.current = next;
    // The person left while the file was on its way: it is in the text now, so save and close as on leaving.
    if (next || !live.current.editing || document.activeElement === field.current) return;
    // Gone on to another field since `Esc` or `⌘Enter`: closing this one must not pull them back.
    if (document.activeElement !== document.body) refocus.current = false;
    persist(live.current.text);
    setEditing(false);
  };

  const open = (event: MouseEvent) => {
    // A link opens, a box is ticked, a section opens, selected text is copied: none of them starts an edit.
    if ((event.target as Element).closest('a, input, summary')) return;
    if (window.getSelection()?.toString()) return;
    // No edit can start: the line says why.
    if (notReady.blocked) notReady.enter();
    else start();
  };

  const toggleTask = (next: string) => {
    session.current = { base: issue.description_version, saved: issue.description };
    persist(next);
  };

  // While the description can't be edited for a reason it says, a click focuses it, so that going on anywhere else takes
  // the line away.
  const early = notReady.blocked
    ? {
        tabIndex: -1,
        // A code block or a table inside takes focus itself: the line goes when focus leaves the whole box.
        onBlur: (event: FocusEvent) => {
          if (!event.currentTarget.contains(event.relatedTarget)) notReady.leave();
        },
      }
    : {};

  const empty = issue.description.trim() === '';
  return (
    // The margin and the page's gap make room for what hangs under this box: "Edit description" (24 px) and the line
    // of a field that is not ready (`NotReadyLine`, 16 px).
    <section
      aria-labelledby="issue-description-heading"
      className="relative mb-8 max-md:mb-12"
      // Files dropped anywhere on the description; the open editor takes its own.
      onDragOver={(event) => {
        if (attachable && carriesFiles(event.dataTransfer)) event.preventDefault();
      }}
      onDrop={(event) => {
        if (event.defaultPrevented || !attachable || !carriesFiles(event.dataTransfer)) return;
        event.preventDefault();
        addFiles(Array.from(event.dataTransfer.files));
      }}
    >
      <h2 id="issue-description-heading" className="sr-only">
        Description
      </h2>
      {draft && (
        <IssueDescriptionConflict
          issueId={issue.id}
          current={issue.description}
          currentVersion={issue.description_version}
          draft={draft}
          canEdit={canEdit}
        />
      )}
      {editing ? (
        <MarkdownEditor
          ref={field}
          aria-label="Description"
          placeholder="Add a description…"
          value={text}
          onChange={setText}
          onIdle={persistIdle}
          idleDelay={1000}
          onSubmit={() => {
            persist(live.current.text);
            refocus.current = true;
            field.current?.blur();
          }}
          onEscape={() => {
            refocus.current = true;
            field.current?.blur();
          }}
          onBlur={leave}
          // Sync can stop with the field open: it turns read-only, and the line says why.
          onFocus={() => {
            // Back in the field, so the next way out decides where focus goes.
            refocus.current = false;
            notReady.enter();
          }}
          readOnly={!canEdit}
          mentionPeople={mentionPeople}
          findIssues={findIssues}
          attach={attach}
          filesRef={files}
          onUploadingChange={onUploadingChange}
          maxLength={MARKDOWN_MAX_LENGTH}
          headingLevel={3}
        />
      ) : empty ? (
        canEdit ? (
          <button
            ref={opener}
            type="button"
            onClick={start}
            className="block w-full rounded-6 px-8 py-8 text-left text-reading text-text-tertiary hover:bg-surface-hover max-md:min-h-44"
          >
            Add a description…
          </button>
        ) : (
          // Not in the tab order and nothing to type into. A click that can't start an edit is answered by the line below.
          // biome-ignore lint/a11y/useKeyWithClickEvents: a key has nothing to open here.
          <p
            {...early}
            onClick={notReady.blocked ? notReady.enter : undefined}
            className="px-8 text-reading text-text-tertiary"
          >
            Add a description…
          </p>
        )
      ) : (
        // biome-ignore lint/a11y/noStaticElementInteractions: a pointer shortcut; the "Edit description" button is the keyboard way in.
        // biome-ignore lint/a11y/useKeyWithClickEvents: see above
        <div
          {...early}
          onClick={canEdit || notReady.blocked ? open : undefined}
          className={cx('px-8', canEdit && 'cursor-text')}
        >
          <MentionMarkdown
            headingLevel={3}
            className="text-reading text-text-primary"
            // A tick saves like typing. Not while there is a draft: the field then holds another text than this one.
            onToggleTask={canEdit && !draft ? toggleTask : undefined}
          >
            {issue.description}
          </MentionMarkdown>
          {canEdit && (
            // Shows while it has focus, hanging under the box without taking room: nothing moves when focus leaves it,
            // so a press further down lands (#682). Above the 44 px hit area of what stands below.
            <button
              ref={opener}
              type="button"
              onClick={start}
              className="sr-only focus-visible:not-sr-only focus-visible:absolute focus-visible:top-full focus-visible:left-8 focus-visible:z-10 focus-visible:rounded-6 focus-visible:px-8 focus-visible:py-2 focus-visible:text-body focus-visible:text-text-secondary"
            >
              Edit description
            </button>
          )}
        </div>
      )}
      {attachable && (
        <div className="flex justify-end">
          <input
            ref={picker}
            type="file"
            multiple
            hidden
            onChange={(event) => {
              const chosen = Array.from(event.currentTarget.files ?? []);
              event.currentTarget.value = '';
              addFiles(chosen);
            }}
          />
          <IconButton
            size="small"
            icon={IconPaperclip}
            label="Attach a file"
            // An open field keeps the focus, so it doesn't close and save under the dialog.
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => picker.current?.click()}
          />
        </div>
      )}
      <NotReadyLine message={notReady.message} below />
    </section>
  );
}

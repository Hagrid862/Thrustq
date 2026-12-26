'use client';

import { IconPaperclip } from '@tabler/icons-react';
import { MARKDOWN_MAX_LENGTH } from '@thrustq/shared';
import {
  type FocusEvent,
  type MouseEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react';
import { carriesFiles } from '../lib/attachment/insert';
import type { AttachFile } from '../lib/attachment/use-attach';
import { cx } from '../lib/cx';
import { useFindIssues } from '../lib/editor/issue-options';
import { useDescriptionDraft } from '../lib/issue/use-description-draft';
import type { DescriptionDraft } from '../lib/local-db';
import type { MentionPerson } from '../lib/mention-picker';
import { safeReportError } from '../lib/report-error';
import type { MutationHandle } from '../lib/sync';
import { useSyncEngine } from '../lib/sync/provider';
import { HAND_OVER_EVENT } from '../lib/sync/upgrade';
import type { useNotReady } from '../lib/sync/use-not-ready';
import { useAfterPress } from '../lib/use-after-press';
import { Button } from './button';
import { IconButton } from './icon-button';
import { useParseAhead } from './markdown';
import { MarkdownEditor, type MarkdownEditorFiles } from './markdown-editor';
import { MentionMarkdown } from './mention-markdown';
import { NotReadyLine } from './not-ready-line';

/**
 * What one stay in the field knows about the saves it made: the version the text was written against (the issue's
 * `description_version` when the person started, and one more for each save of theirs, which the server counts the
 * same way) and the text last handed over (to a save or to the draft), so the same text is not handed over twice. The
 * base is **not** read again from the store while typing: a pull may bring someone else's version meanwhile, and a save against it would silently replace
 * their text. Against the version the person started from, the server refuses such a save and the text becomes a draft.
 */
type Session = { base: number; saved: string };

type Props = {
  /** The issue or the document: what a draft is kept under. */
  id: string;
  value: string;
  version: number;
  canEdit: boolean;
  notReady: ReturnType<typeof useNotReady>;
  /** Sends the text, written against `base`, on top of `over`. `null` when nothing was queued. */
  save: (text: string, base: number, over: string) => Promise<MutationHandle | null>;
  /**
   * True while the text is not ready to be saved by itself: a pause then saves nothing. Leaving the field saves it, as
   * `⌘Enter` and the page going away do.
   */
  unfinished?: (text: string, caret: number, saved: string) => boolean;
  /** The notice of a kept draft. */
  conflict: (draft: DescriptionDraft) => ReactNode;
  attach: AttachFile | undefined;
  /** What else acts on the text (its reactions), in one row with "Attach a file" under it. */
  toolbar?: ReactNode;
  mentionPeople: readonly MentionPerson[];
  /** The region's name ("Description"), the empty field's words and the button that opens it. */
  words: { name: string; placeholder: string; edit: string };
  /** A document's page: the text is long, so its editor starts taller and grows with it. */
  tall?: boolean;
};

/**
 * A Markdown text that is saved as it is written: an issue's description (components.md, `issue/description`; F9, F17)
 * and the text of a document (#710). The body in `type/reading`, or the placeholder when it is empty. Click it (or Tab
 * to the edit button) and it becomes the framed editor of the comment box: Write / Preview, "Attach a file" and "Done".
 *
 * It saves when focus leaves the editor, on `⌘Enter`, after a second without typing, and when the page hides or goes,
 * with the version the text was written against, silently, also offline. `Esc` leaves the editor and keeps the text.
 * Typing is never interrupted: the field holds its own text, and what a pull brings (a new text, a rolled-back save)
 * shows only when the person is not in it.
 *
 * When the server refuses a save because someone else changed the text meanwhile, the text is kept as a draft
 * (`TextConflict`: Compare, Use mine, Discard). While a draft exists the field edits the draft and nothing is sent, so
 * a later save can never replace the other person's text. Drafts are shared between tabs: a field nobody typed in
 * follows the draft as another tab makes, edits or discards it, and only typed text is written into it. Text two tabs
 * typed without seeing each other's is kept both in the draft (`mergeDraftText`), never one over the other.
 *
 * A region with its own heading, so the headings inside the Markdown start at `h3`.
 */
export function SavedMarkdown({
  id,
  value,
  version,
  canEdit,
  notReady,
  save,
  unfinished,
  conflict,
  attach,
  toolbar,
  mentionPeople,
  words,
  tall,
}: Props) {
  const engine = useSyncEngine();
  const draft = useDescriptionDraft(id);
  const findIssues = useFindIssues();
  const headingId = useId();
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState('');
  useParseAhead(editing ? text : null);
  const field = useRef<HTMLTextAreaElement>(null);
  /** A key left the field: focus goes to the button that opens it again, not to the page. */
  const refocus = useRef(false);
  const opener = useRef<HTMLButtonElement>(null);
  const afterPress = useAfterPress();
  const files = useRef<MarkdownEditorFiles>(null);
  /** The box of the open editor: focus moving inside it (to Preview, to "Attach a file") is not leaving it. */
  const box = useRef<HTMLDivElement>(null);
  /** The editor opened over rendered text: it is lifted by its own inset, so the first line stays where it was. */
  const [lifted, setLifted] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  /** Files chosen or dropped while the description was not being edited: added once the editor is there. */
  const [pending, setPending] = useState<readonly File[]>();
  /** A file is on its way: the editor stays, so there is a text for it to go into. */
  const uploading = useRef(false);
  const session = useRef<Session>({ base: version, saved: value });
  /** The newest state the handlers below read: they run from timers and listeners that outlive a render. */
  const live = useRef({ editing, text });
  live.current = { editing, text };

  const persist = useCallback(
    (next: string) => {
      const { base, saved } = session.current;
      // Only what was typed here: a field left as it was must not replace another tab's draft, or send one it discarded.
      if (next === saved) return;
      if (engine?.getDraft(id)) {
        session.current = { base, saved: next };
        engine.editDraft(id, next, saved).catch(safeReportError);
        return;
      }
      session.current = { base: base + 1, saved: next };
      // `saved` goes with it: what this text was typed on top of, in case the save ends in a draft.
      void save(next, base, saved).then((handle) => {
        // Nothing was sent (no engine, or the queue write failed and said so): the text is not saved yet.
        if (handle === null && session.current.saved === next) session.current = { base, saved };
      });
    },
    [engine, id, save],
  );

  const persistIdle = (next: string) => {
    const caret = field.current?.selectionStart ?? next.length;
    if (!unfinished?.(next, caret, session.current.saved)) persist(next);
  };

  const start = () => {
    if (!canEdit) return;
    refocus.current = false;
    const shown = engine?.getDraft(id)?.text ?? value;
    session.current = { base: version, saved: shown };
    setText(shown);
    setLifted(shown.trim() !== '');
    setEditing(true);
  };

  // The draft changed under an open field (another tab, or a refused save). A field still as it was handed over shows
  // what there is now, so typing goes on from it and doesn't replace text the person hasn't seen.
  const draftText = draft?.text;
  // biome-ignore lint/correctness/useExhaustiveDependencies: only a change of the draft moves the field, never a pull.
  useEffect(() => {
    if (!live.current.editing || live.current.text !== session.current.saved) return;
    const shown = draftText ?? value;
    session.current = { base: version, saved: shown };
    setText(shown);
  }, [draftText]);

  // In the field: focus it with the caret after the text.
  useEffect(() => {
    if (!editing) return;
    const element = field.current;
    if (!element) return;
    // A long text stays where the person is reading: the caret at its end would else take the page down there.
    element.focus({ preventScroll: tall });
    element.setSelectionRange(element.value.length, element.value.length);
  }, [editing, tall]);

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
      if (!box.current?.contains(document.activeElement) && !uploading.current) setEditing(false);
    });
  };

  /** `⌘Enter` and "Done": saved, closed, and focus back on the button that opens it. */
  const done = () => {
    persist(live.current.text);
    refocus.current = true;
    const active = document.activeElement;
    if (active instanceof HTMLElement && box.current?.contains(active)) active.blur();
    else setEditing(false);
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
    if (next || !live.current.editing || box.current?.contains(document.activeElement)) return;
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
    session.current = { base: version, saved: value };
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

  const empty = value.trim() === '';
  return (
    // The margin and the page's gap make room for what hangs under this box: "Edit description" (24 px) and the line
    // of a field that is not ready (`NotReadyLine`, 16 px).
    <section
      aria-labelledby={headingId}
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
      <h2 id={headingId} className="sr-only">
        {words.name}
      </h2>
      {draft && conflict(draft)}
      {editing ? (
        // Focusable only by a press: Safari focuses no button, so a press on "Preview" lands on the box and stays in it.
        // biome-ignore lint/a11y/noStaticElementInteractions: it only tells when focus or `Esc` leaves the editor in it.
        <div
          ref={box}
          tabIndex={-1}
          className={cx('rounded-8 focus-visible:outline-none', lifted && '-mt-9')}
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget)) leave();
          }}
          onKeyDown={(event) => {
            // The field answers `Esc` itself; this is for the preview and the row under it.
            if (event.key !== 'Escape' || event.target === field.current) return;
            refocus.current = true;
            (event.target as HTMLElement).blur();
          }}
        >
          <MarkdownEditor
            ref={field}
            tall={tall}
            aria-label={words.name}
            placeholder={words.placeholder}
            value={text}
            onChange={setText}
            onIdle={persistIdle}
            idleDelay={1000}
            onSubmit={done}
            onEscape={() => {
              refocus.current = true;
              field.current?.blur();
            }}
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
            preview={MentionMarkdown}
            footer={
              <>
                {attachable && (
                  <IconButton
                    size="small"
                    icon={IconPaperclip}
                    label="Attach a file"
                    // The field keeps the focus and the caret, so the file goes where the person was.
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => files.current?.choose()}
                  />
                )}
                <Button size="small" onClick={done}>
                  Done
                </Button>
              </>
            }
          />
        </div>
      ) : empty ? (
        canEdit ? (
          <button
            ref={opener}
            type="button"
            onClick={start}
            className="block w-full rounded-8 px-8 py-8 text-left text-reading text-text-tertiary hover:bg-surface-hover max-md:min-h-44"
          >
            {words.placeholder}
          </button>
        ) : (
          // Not in the tab order and nothing to type into. A click that can't start an edit is answered by the line below.
          // biome-ignore lint/a11y/useKeyWithClickEvents: a key has nothing to open here.
          <p
            {...early}
            onClick={notReady.blocked ? notReady.enter : undefined}
            className="px-8 text-reading text-text-tertiary"
          >
            {words.placeholder}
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
            // A table as wide as the column, like a code block.
            className="text-reading text-text-primary [&_table]:w-full"
            // A tick saves like typing. Not while there is a draft: the field then holds another text than this one.
            onToggleTask={canEdit && !draft ? toggleTask : undefined}
          >
            {value}
          </MentionMarkdown>
          {canEdit && (
            // Shows while it has focus, hanging under the box without taking room: nothing moves when focus leaves it,
            // so a press further down lands (#682). Above the 44 px hit area of what stands below.
            <button
              ref={opener}
              type="button"
              onClick={start}
              className="sr-only focus-visible:not-sr-only focus-visible:absolute focus-visible:top-full focus-visible:left-8 focus-visible:z-10 focus-visible:rounded-8 focus-visible:px-8 focus-visible:py-2 focus-visible:text-body focus-visible:text-text-secondary"
            >
              {words.edit}
            </button>
          )}
        </div>
      )}
      {((attachable && !editing) || toolbar) && (
        <div className="mt-4 flex flex-wrap items-center gap-4 px-8 empty:hidden">
          {toolbar}
          {attachable && !editing && (
            <>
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
            </>
          )}
        </div>
      )}
      <NotReadyLine message={notReady.message} below />
    </section>
  );
}

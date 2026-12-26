'use client';

import {
  type ClipboardEvent,
  type ComponentPropsWithRef,
  type ComponentType,
  type KeyboardEvent,
  type ReactNode,
  type Ref,
  useCallback,
  useEffect,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { attachmentEdit, carriesFiles, FILES_AT_ONCE, pastedFiles } from '../lib/attachment/insert';
import type { AttachFile } from '../lib/attachment/use-attach';
import { caretCoordinates } from '../lib/caret-coordinates';
import { cx } from '../lib/cx';
import { commandEdit, editorCommands, matchCommands } from '../lib/editor/commands';
import { type Emoji, loadEmoji, matchEmoji } from '../lib/editor/emoji';
import type { IssueOption } from '../lib/editor/issue-options';
import { type Trigger, type TriggerKind, triggerAt } from '../lib/editor/triggers';
import {
  continueList,
  type Edit,
  indentLines,
  linkOnPaste,
  mapOffset,
  type Selection,
  toggleWrap,
} from '../lib/markdown-editing';
import { type MentionPerson, matchMentionPeople, mentionEdit, mentionQueryAt } from '../lib/mention-picker';
import { matchesShortcut, type ShortcutId } from '../lib/shortcuts/definitions';
import { toast } from '../lib/toast';
import { Avatar } from './avatar';
import { useFieldControl } from './field';
import { FormatToolbar } from './format-toolbar';
import type { MarkdownHeadingLevel } from './markdown';
import { SegmentedControl } from './segmented-control';
import { StatusIcon } from './status-icon';
import { type Suggestion, SuggestionList, suggestionOptionId } from './suggestion-list';
import { textControlEdge } from './text-input';

export type MarkdownEditorMode = 'write' | 'preview';

/** What a host can ask of the editor (#701): the system's dialog for files to attach, or to add ones it has. */
export type MarkdownEditorFiles = { choose: () => void; add: (files: readonly File[]) => void };

type TextareaProps = Omit<
  ComponentPropsWithRef<'textarea'>,
  'value' | 'defaultValue' | 'onChange' | 'onSubmit' | 'children' | 'className'
>;

type Props = TextareaProps & {
  /** The Markdown text. The editor is controlled: it never keeps its own copy. */
  value: string;
  onChange: (value: string) => void;
  /**
   * `⌘Enter` / `Ctrl Enter`: save the description, send the comment. Without it the key is left alone, so a
   * dialog's own `submit` shortcut (quick create) still gets it.
   */
  onSubmit?: () => void;
  /**
   * `Esc` in the field. Default: leave the field and keep the text (components.md, `issue/description`).
   * The key is never stopped, so a dialog around the editor still sees it; a host that wants `Esc` for
   * itself (quick create's discard question) passes its own handler.
   */
  onEscape?: (event: KeyboardEvent<HTMLTextAreaElement>) => void;
  /** Called once after `idleDelay` ms without a change: the autosave seam (#107), next to `onBlur`. */
  onIdle?: (value: string) => void;
  idleDelay?: number;
  /**
   * What draws the preview (`MentionMarkdown`). Passing it shows the Write / Preview switch above the field (comments);
   * the description has none: components.md draws it with no buttons and no helper line. The host imports it, not the
   * editor: the renderer is the heavy part, and the editor is also in quick create, which every signed-in page loads and
   * which has no preview (#609).
   */
  preview?: ComponentType<{
    children: string;
    headingLevel?: MarkdownHeadingLevel;
    onToggleTask?: (markdown: string) => void;
  }>;
  /** Controlled mode; leave out to let the switch keep it. */
  mode?: MarkdownEditorMode;
  onModeChange?: (mode: MarkdownEditorMode) => void;
  /** Passed to `preview`. */
  headingLevel?: MarkdownHeadingLevel;
  /**
   * The people the `@` picker offers (P8: those who can see the issue; `useIssueMentionPeople`). Without it `@` is a
   * plain character. While it is empty no list shows; one opens once people arrive for an `@` already typed.
   */
  mentionPeople?: readonly MentionPerson[];
  /** The issues `#` and a query offer (#698; `useFindIssues`). Without it `#` is a plain character. */
  findIssues?: (query: string) => readonly IssueOption[];
  /**
   * Adds a file (#701; `useAttach`). With it, pasting or dropping files, and `/` "Attach a file", send each one and put
   * its Markdown where the caret was. Without it files are left to the browser.
   */
  attach?: AttachFile;
  /** Says when files are on their way, so a host doesn't close or send before they are in the text. */
  onUploadingChange?: (uploading: boolean) => void;
  /** For a host's own "Attach a file" button. */
  filesRef?: Ref<MarkdownEditorFiles>;
  /**
   * Makes the editor a composer (comments, updates): one field holding the text and, in a row along its bottom, the
   * Write / Preview switch and these actions.
   */
  footer?: ReactNode;
  /**
   * A composer's footer needs the whole row, as for a line about why the field takes no text on a narrow screen: the
   * Write / Preview switch steps aside, so the row stays as tall as it was.
   */
  hideModeSwitch?: boolean;
  /** The field with no box of its own, for a form whose title has none either (create issue). */
  bare?: boolean;
  /** Layout only, on the box around the switch and the field. */
  className?: string;
  /** A composer for a long text (a document): it starts tall and grows with its text instead of scrolling. */
  tall?: boolean;
};

const modeOptions = [
  { value: 'write', label: 'Write' },
  { value: 'preview', label: 'Preview' },
] as const;

const wrappers: Partial<Record<ShortcutId, string>> = {
  'editor.bold': '**',
  'editor.italic': '_',
  'editor.code': '`',
  'editor.strikethrough': '~~',
};

/** What each list is called. */
const listNames: Record<TriggerKind, string> = {
  mention: 'People',
  issue: 'Issues',
  emoji: 'Emoji',
  command: 'Commands',
};

/** A row of a list and what picking it does: a person to mention, a command to run, or text to put in. */
type Item = Suggestion & { person?: MentionPerson; command?: Parameters<typeof commandEdit>[3]; insert?: string };

/** The toolbar is at most this wide; it stands this far above the line of the selection. */
const TOOLBAR_WIDTH = 320;
const TOOLBAR_HEIGHT = 40;

/** `field-sizing: content` grows the field in CSS; where it is missing (Firefox) the height is set by hand. */
const sizesItself = () => typeof CSS !== 'undefined' && CSS.supports?.('field-sizing', 'content') === true;

function insertText(element: HTMLTextAreaElement, edit: Edit) {
  const expected = element.value.slice(0, edit.start) + edit.insert + element.value.slice(edit.end);
  element.focus();
  element.setSelectionRange(edit.start, edit.end);
  let inserted = false;
  try {
    // The browser's own insertion: it lands on the undo stack, so `⌘Z` undoes the formatting like typing.
    // It fires `input`, which reaches `onChange` like a key press.
    if (edit.insert) inserted = document.execCommand?.('insertText', false, edit.insert) ?? false;
    else inserted = edit.start === edit.end || (document.execCommand?.('delete') ?? false);
  } catch {
    inserted = false;
  }
  if (!inserted) {
    // No `execCommand` (or it refused): the text changes, but this step is not on the browser's undo stack.
    element.setRangeText(edit.insert, edit.start, edit.end);
  } else if (element.value !== expected) {
    element.value = expected;
  }
  element.setSelectionRange(edit.selection.start, edit.selection.end);
  return { inserted, value: element.value };
}

/**
 * The multi-line Markdown editor of descriptions and comments (components.md, `issue/description` editing;
 * #186): a native `textarea` with plain Markdown in and out. The edge of every field, the 2 px focus ring outside,
 * `type/reading`; min height 120, grows with its text up to 480, then scrolls. With a `footer` it is a composer: one
 * box, the text over a row of actions, from 64 px.
 *
 * Keys: `⌘B` bold, `⌘I` italic, `⌘E` code, `⌘]` / `⌘[` indent (the shortcut table, `editor` scope).
 * `Enter` continues a list, a task list or a quote, and ends it on an empty item. Pasting a URL over
 * selected text makes a link. None of these edit a `readOnly` field. `Tab` moves focus (never trapped).
 * `⌘Enter` goes to `onSubmit`, `Esc` to `onEscape`. Nothing is handled while an input method composes.
 * `@` offers people, `#` issues, `:` emoji and `/` blocks (#698); `⌘⇧X` strikes through, and selected text has a
 * floating formatting toolbar.
 * Formatting is inserted with the browser's own `insertText`, so `⌘Z` undoes it.
 *
 * Label it with `Field` or `aria-label` ("Add a comment", accessibility.md). Not aware of sync or autosave:
 * `onBlur`, `onIdle` and `onSubmit` are the seams; a new `value` from outside keeps the caret with its text.
 */
export function MarkdownEditor({
  value,
  onChange,
  onSubmit,
  onEscape,
  onIdle,
  idleDelay = 1000,
  preview: Preview,
  mode: modeProp,
  onModeChange,
  headingLevel,
  mentionPeople,
  findIssues,
  attach,
  onUploadingChange,
  filesRef,
  footer,
  hideModeSwitch = false,
  bare = false,
  className,
  tall = false,
  ref,
  onKeyDown,
  onPaste,
  onSelect,
  onBlur,
  onFocus,
  onCompositionStart,
  onCompositionEnd,
  ...rest
}: Props) {
  const textarea = useFieldControl(rest);
  const elementRef = useRef<HTMLTextAreaElement | null>(null);
  /** The text and selection the field had when the person last touched it. */
  const last = useRef<{ text: string } & Selection>({ text: value, start: value.length, end: value.length });
  const composing = useRef(false);
  const idleTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const latest = useRef({ onChange, onIdle });
  latest.current = { onChange, onIdle };
  const [ownMode, setOwnMode] = useState<MarkdownEditorMode>('write');
  const mode = modeProp ?? ownMode;
  const previewId = useId();

  // The pickers (#438, #698). `trigger` is the `@query`, `#query`, `:query` or `/query` the caret is in, worked out from
  // the text and the caret after every change and move, so paste, undo and the mouse give the same answer as typing.
  const listId = useId();
  const triggerRef = useRef<Trigger | null>(null);
  const [trigger, setTrigger] = useState<Trigger | null>(null);
  /** The character the list was closed on with `Esc`: it stays closed until the caret leaves it or a new one starts. */
  const [dismissed, setDismissed] = useState<number | null>(null);
  const [active, setActive] = useState(0);
  const [anchor, setAnchor] = useState<{ top?: number; bottom?: number; left: number } | null>(null);
  const [emoji, setEmoji] = useState<readonly Emoji[]>();
  const wantsEmoji = trigger?.kind === 'emoji';
  // biome-ignore lint/correctness/useExhaustiveDependencies: a load that failed is tried again as the query changes.
  useEffect(() => {
    if (!wantsEmoji || emoji) return;
    let gone = false;
    loadEmoji().then(
      (list) => !gone && setEmoji(list),
      () => {},
    );
    return () => {
      gone = true;
    };
  }, [wantsEmoji, emoji, trigger?.query]);

  const items = useMemo((): Item[] => {
    if (!trigger) return [];
    const { kind, query } = trigger;
    if (kind === 'mention') {
      return matchMentionPeople(mentionPeople ?? [], query).map((person) => ({
        key: person.id,
        label: person.name,
        detail: person.email && person.email !== person.name ? person.email : undefined,
        leading: <Avatar name={person.name} userId={person.id} size={16} />,
        person,
      }));
    }
    if (kind === 'issue') {
      return (findIssues?.(query) ?? []).map((issue) => ({
        key: issue.key,
        label: `${issue.key} ${issue.title}`,
        said: issue.statusName,
        leading: <StatusIcon status={issue.status} name={issue.statusName} color={issue.statusColor} />,
        insert: issue.key,
      }));
    }
    if (kind === 'emoji') {
      return (emoji ? matchEmoji(emoji, query) : []).map((found) => ({
        key: found.name,
        label: `:${found.name}:`,
        leading: found.emoji,
        insert: found.emoji,
      }));
    }
    const offered = editorCommands.filter(
      ({ id }) =>
        (id !== 'mention' || mentionPeople?.length) && (id !== 'issue' || findIssues) && (id !== 'file' || attach),
    );
    return matchCommands(offered, query).map(({ id, label, hint }) => ({ key: id, label, detail: hint, command: id }));
  }, [trigger, mentionPeople, findIssues, emoji, attach]);

  // A field that can't be edited has no list: it is gone, and with it its keys.
  const editable = !textarea.readOnly && !textarea.disabled;
  const open = trigger !== null && trigger.start !== dismissed && mode === 'write' && editable && items.length > 0;
  const activeIndex = Math.min(active, items.length - 1);
  const triggerStart = trigger?.start;

  /** The list the caret is in: the one whose character is nearest. */
  const findTrigger = (element: HTMLTextAreaElement, text: string): Trigger | null => {
    const selection = { start: element.selectionStart, end: element.selectionEnd };
    const mention = mentionPeople ? mentionQueryAt(text, selection) : null;
    const other = triggerAt(text, selection, findIssues ? ['issue', 'emoji', 'command'] : ['emoji', 'command']);
    return mention && (!other || mention.start > other.start) ? { kind: 'mention', ...mention } : other;
  };

  const show = (next: Trigger | null) => {
    triggerRef.current = next;
    setTrigger(next);
  };

  /** `typed`: the text changed at the caret. Without it the caret only moved. */
  const refreshTrigger = (element: HTMLTextAreaElement, typed: boolean) => {
    // An empty list counts: the people may arrive after the `@` was typed, and the picker opens then.
    let next = !element.readOnly && !composing.current ? findTrigger(element, element.value) : null;
    const before = triggerRef.current;
    // `#`, `:` and `/` open as their text is typed, not for a caret that arrives at one already there: the next
    // `Enter` after "see /table" is a new line, not a table.
    const arrived =
      !typed && next?.kind !== 'mention' && (before?.kind !== next?.kind || before?.start !== next?.start);
    if (arrived) next = null;
    if (before?.start !== next?.start || before?.query !== next?.query || before?.kind !== next?.kind) {
      show(next);
      setActive(0);
    }
    setDismissed((current) => (next && next.start === current ? current : null));
  };

  // Where the list goes: under the line of its character, or above it where the window has no room below (the comment
  // box sits at the foot of the page). Placed by that character, not the caret, so it does not slide while the person
  // types.
  // biome-ignore lint/correctness/useExhaustiveDependencies: measures again when the text changes (the field may scroll or wrap).
  useLayoutEffect(() => {
    const element = elementRef.current;
    if (!open || triggerStart === undefined || !element) {
      setAnchor(null);
      return;
    }
    const caret = caretCoordinates(element, triggerStart);
    const room = window.innerHeight - element.getBoundingClientRect().top - caret.top - caret.height;
    const left = Math.max(0, Math.min(caret.left, element.offsetWidth - 360));
    setAnchor(
      room < 280 && element.getBoundingClientRect().top + caret.top > room
        ? { bottom: element.offsetHeight - caret.top + 4, left }
        : { top: caret.top + caret.height + 4, left },
    );
  }, [open, triggerStart, value]);

  // The formatting toolbar: by the selection, while the field has the focus.
  const [focused, setFocused] = useState(false);
  const [selected, setSelected] = useState<Selection | null>(null);
  /** `docked` on a touch screen: a row under the text, where it covers nothing and stands by the keyboard. */
  const [toolbarAt, setToolbarAt] = useState<{ top: number; left: number } | 'docked' | null>(null);
  const toolbar = focused && selected !== null && !open && mode === 'write' && editable;
  const rememberSelection = (element: HTMLTextAreaElement) => {
    const { selectionStart: start, selectionEnd: end } = element;
    setSelected((current) => {
      if (start === end) return null;
      return current?.start === start && current.end === end ? current : { start, end };
    });
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: measures again when the text changes.
  useLayoutEffect(() => {
    const element = elementRef.current;
    if (!toolbar || !selected || !element) {
      setToolbarAt(null);
      return;
    }
    if (window.matchMedia?.('(pointer: coarse)').matches) {
      setToolbarAt('docked');
      return;
    }
    const first = caretCoordinates(element, selected.start);
    const above = element.getBoundingClientRect().top + first.top >= TOOLBAR_HEIGHT;
    const last = above ? first : caretCoordinates(element, selected.end);
    setToolbarAt({
      top: above ? first.top - TOOLBAR_HEIGHT : last.top + last.height + 4,
      left: Math.max(0, Math.min(first.left - 8, element.offsetWidth - TOOLBAR_WIDTH)),
    });
  }, [toolbar, selected, value]);

  const setRef = useCallback(
    (element: HTMLTextAreaElement | null) => {
      elementRef.current = element;
      if (typeof ref === 'function') return ref(element);
      if (ref) (ref as { current: HTMLTextAreaElement | null }).current = element;
    },
    [ref],
  ) as Ref<HTMLTextAreaElement>;

  const remember = (element: HTMLTextAreaElement) => {
    last.current = { text: element.value, start: element.selectionStart, end: element.selectionEnd };
  };

  const changed = (next: string) => {
    latest.current.onChange(next);
    if (!latest.current.onIdle) return;
    clearTimeout(idleTimer.current);
    idleTimer.current = setTimeout(() => latest.current.onIdle?.(next), idleDelay);
  };

  useEffect(() => () => clearTimeout(idleTimer.current), []);

  /** Keeps the list on its character when the text around it was replaced, and closes it when the query is gone. */
  const followTrigger = (element: HTMLTextAreaElement, before: string, after: string) => {
    const old = triggerRef.current;
    if (!old) return;
    const start = mapOffset(before, after, old.start);
    const found = findTrigger(element, after);
    const next = found?.kind === old.kind && found.start === start && found.query === old.query ? found : null;
    show(next);
    setDismissed((current) => (next && current === old.start ? next.start : null));
  };

  // A value from outside (a synced edit, a reset): React has written it and put the caret at the end.
  // Move the caret back to where its text went.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the value changes; the rest is read as it is then.
  useLayoutEffect(() => {
    const element = elementRef.current;
    const before = last.current;
    if (!element || value === before.text) return;
    // What was waiting to be saved as idle is not in the field any more: it must not be saved over this value.
    clearTimeout(idleTimer.current);
    if (document.activeElement === element) {
      const start = mapOffset(before.text, value, before.start);
      const end = Math.max(start, mapOffset(before.text, value, before.end));
      element.setSelectionRange(start, end);
      last.current = { text: value, start, end };
    } else {
      last.current = { text: value, start: element.selectionStart, end: element.selectionEnd };
    }
    followTrigger(element, before.text, value);
  }, [value]);

  // Without `field-sizing`: grow to the text, the CSS `max-height` caps it and the field scrolls.
  // biome-ignore lint/correctness/useExhaustiveDependencies: measures again whenever the text changes.
  useLayoutEffect(() => {
    const element = elementRef.current;
    if (!element || sizesItself() || mode !== 'write') return;
    element.style.height = 'auto';
    const edges = element.offsetHeight - element.clientHeight;
    element.style.height = `${element.scrollHeight + edges}px`;
  }, [value, mode]);

  const apply = (element: HTMLTextAreaElement, edit: Edit) => {
    const { value: next } = insertText(element, edit);
    // A native insertion fires `input`, which already went through `onChange` and `remember`.
    const reported = last.current.text === next;
    remember(element);
    if (!reported) changed(next);
  };

  const pick = (index: number) => {
    const element = elementRef.current;
    const current = triggerRef.current;
    const item = items[index];
    if (!element || !current || !item) return;
    const caret = element.selectionStart;
    let change: Edit;
    if (item.person) change = mentionEdit(element.value, current, caret, item.person);
    else if (item.command) change = commandEdit(element.value, current.start, caret, item.command);
    else {
      // A space after an issue's key, so the next word isn't part of it.
      const next = element.value[caret];
      const space = current.kind === 'issue' && (next === undefined || !/\s/.test(next)) ? ' ' : '';
      const insert = `${item.insert ?? ''}${space}`;
      const at = current.start + insert.length;
      change = { start: current.start, end: caret, insert, selection: { start: at, end: at } };
    }
    show(null);
    apply(element, change);
    if (item.command === 'file') picker.current?.click();
    // A command that asks for a person leaves the caret after an `@`: its list opens.
    refreshTrigger(element, true);
    rememberSelection(element);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    onKeyDown?.(event);
    const native = event.nativeEvent;
    // 229: the key belongs to an input method (Safari reports the committing `Enter` this way).
    if (event.defaultPrevented || composing.current || native.isComposing || native.keyCode === 229) return;
    const element = event.currentTarget;
    const selection = { start: element.selectionStart, end: element.selectionEnd };

    // Closed before it could show: the people are still to come, and must not open it then. The key is still the
    // field's own.
    if (event.key === 'Escape' && trigger?.kind === 'mention' && !mentionPeople?.length) setDismissed(trigger.start);

    // The `:` that closes a name, `:smile:`, puts the emoji in.
    // Not after `Esc`: whoever closed the list wants the name as typed.
    const closing = event.key === ':' && trigger?.kind === 'emoji' && trigger.start !== dismissed;
    if (closing && !element.readOnly && selection.start === selection.end) {
      const name = trigger.query.toLowerCase();
      const found = emoji?.find((entry) => entry.names.includes(name));
      if (found && selection.start === trigger.start + 1 + trigger.query.length) {
        event.preventDefault();
        const at = trigger.start + found.emoji.length;
        show(null);
        apply(element, {
          start: trigger.start,
          end: selection.start,
          insert: found.emoji,
          selection: { start: at, end: at },
        });
        return;
      }
    }

    // The open list comes first: its keys are the arrows, `Enter` (insert, no list continuation, no submit: `⌘Enter`
    // still submits) and `Esc`, which closes the list only, so it must not reach the dialog or the `onEscape` around it.
    if (open && !event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey) {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        setActive((activeIndex + (event.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length);
        return;
      }
      if (event.key === 'Enter') {
        event.preventDefault();
        pick(activeIndex);
        return;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        setDismissed(triggerStart ?? null);
        return;
      }
    }

    if (onSubmit && matchesShortcut(native, 'submit')) {
      event.preventDefault();
      onSubmit();
      return;
    }
    if (matchesShortcut(native, 'close')) {
      if (onEscape) onEscape(event);
      else element.blur();
      return;
    }
    // Read-only: the field must not change, so no formatting, indenting or list continuation (the keys then do
    // what the browser does in a read-only field).
    if (element.readOnly) return;
    for (const [id, marker] of Object.entries(wrappers)) {
      if (marker && matchesShortcut(native, id as ShortcutId)) {
        event.preventDefault();
        apply(element, toggleWrap(element.value, selection, marker));
        return;
      }
    }
    const direction = matchesShortcut(native, 'editor.indent') ? 1 : matchesShortcut(native, 'editor.outdent') ? -1 : 0;
    if (direction) {
      event.preventDefault();
      const edit = indentLines(element.value, selection, direction);
      if (edit) apply(element, edit);
      return;
    }
    if (event.key === 'Enter' && !event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey) {
      const edit = continueList(element.value, selection);
      if (edit) {
        event.preventDefault();
        apply(element, edit);
      }
    }
  };

  const handlePaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    onPaste?.(event);
    if (event.defaultPrevented) return;
    const element = event.currentTarget;
    if (element.readOnly) return;
    const files = attach ? pastedFiles(event.clipboardData) : [];
    if (files.length > 0) {
      event.preventDefault();
      addFiles(files);
      return;
    }
    const edit = linkOnPaste(
      element.value,
      { start: element.selectionStart, end: element.selectionEnd },
      event.clipboardData.getData('text/plain'),
    );
    if (!edit) return;
    event.preventDefault();
    apply(element, edit);
  };

  const closeList = () => show(null);

  // Files (#701). One goes at a time, and each is put where the caret was when it was added: the text may have been
  // typed into since.
  const picker = useRef<HTMLInputElement>(null);
  const [waiting, setWaiting] = useState(0);
  const queue = useRef<Promise<void>>(Promise.resolve());
  const present = useRef(true);
  const valueNow = useRef(value);
  valueNow.current = value;
  const reportUploading = useRef(onUploadingChange);
  reportUploading.current = onUploadingChange;
  useEffect(() => {
    present.current = true;
    return () => {
      present.current = false;
    };
  }, []);
  const uploading = waiting > 0;
  useEffect(() => {
    if (!uploading) return;
    reportUploading.current?.(true);
    return () => reportUploading.current?.(false);
  }, [uploading]);

  // A file let go beside the field would replace the page with the file, and lose what wasn't sent with it.
  const takesFiles = attach !== undefined && editable;
  useEffect(() => {
    if (!takesFiles) return;
    const refuse = (event: DragEvent) => {
      if (event.defaultPrevented || !carriesFiles(event.dataTransfer)) return;
      if (event.target instanceof HTMLInputElement && event.target.type === 'file') return;
      event.preventDefault();
      if (event.type === 'dragover' && event.dataTransfer) event.dataTransfer.dropEffect = 'none';
    };
    window.addEventListener('dragover', refuse);
    window.addEventListener('drop', refuse);
    return () => {
      window.removeEventListener('dragover', refuse);
      window.removeEventListener('drop', refuse);
    };
  }, [takesFiles]);

  const place = (markdown: string, anchor: { text: string; at: number }) => {
    if (!present.current) {
      toast('A file wasn’t added to the text: the field was closed.', { kind: 'rollback' });
      return;
    }
    const element = elementRef.current;
    const text = valueNow.current;
    const edit = attachmentEdit(text, mapOffset(anchor.text, text, anchor.at), markdown);
    const next = `${text.slice(0, edit.start)}${edit.insert}${text.slice(edit.end)}`;
    if (textarea.maxLength !== undefined && next.length > textarea.maxLength) {
      toast('A file wasn’t added: the text is too long.', { kind: 'rollback' });
      return;
    }
    if (element && document.activeElement === element) {
      // The person may be typing on: their caret stays with their text, and moves only when the file went in before it.
      const moved = (offset: number) => (offset < edit.start ? offset : offset + edit.insert.length);
      const selection = { start: moved(element.selectionStart), end: moved(element.selectionEnd) };
      apply(element, { ...edit, selection });
    } else {
      last.current = { text: next, ...edit.selection };
      changed(next);
    }
    valueNow.current = next;
    anchor.text = next;
    anchor.at = edit.selection.start;
  };
  // The text goes on changing while a file is sent: what places it is read when it has arrived.
  const placeNow = useRef(place);
  placeNow.current = place;

  const addFiles = (files: readonly File[]) => {
    if (!attach || !editable || files.length === 0) return;
    if (files.length > FILES_AT_ONCE) toast(`Only ${FILES_AT_ONCE} files can be added at once.`);
    const text = valueNow.current;
    const anchor = { text, at: elementRef.current?.selectionEnd ?? text.length };
    for (const file of files.slice(0, FILES_AT_ONCE)) {
      setWaiting((count) => count + 1);
      queue.current = queue.current.then(async () => {
        // Nothing more is sent for a field that was closed: it would only take room nobody sees.
        const markdown = present.current ? await attach(file) : null;
        if (markdown !== null) placeNow.current(markdown, anchor);
        setWaiting((count) => count - 1);
      });
    }
  };

  const addNow = useRef(addFiles);
  addNow.current = addFiles;
  useImperativeHandle(
    filesRef,
    () => ({ choose: () => picker.current?.click(), add: (files) => addNow.current(files) }),
    [],
  );

  const changeMode = (next: MarkdownEditorMode) => {
    if (modeProp === undefined) setOwnMode(next);
    onModeChange?.(next);
  };

  /** A box ticked in the preview: the field's text changes, as if it were typed. */
  const toggleTask = (next: string) => {
    last.current = { text: next, start: next.length, end: next.length };
    changed(next);
  };

  const boxed = footer !== undefined;
  const modeSwitch = Preview && (
    <SegmentedControl
      label="Editor mode"
      options={modeOptions}
      value={mode}
      onValueChange={changeMode}
      className="self-start"
    />
  );

  return (
    <div
      className={cx(
        'flex min-w-0 flex-col',
        boxed
          ? cx(
              textControlEdge,
              // A document's editor is the page itself: the 1 px edge turns teal, and no heavy ring stands round it.
              // Forced colors keep the ring, as they paint the edge alike.
              tall
                ? 'has-[textarea:focus-visible]:border-accent-focus forced-colors:has-[textarea:focus-visible]:outline-2 forced-colors:has-[textarea:focus-visible]:outline-solid'
                : 'has-[textarea:focus-visible]:outline-2 has-[textarea:focus-visible]:-outline-offset-1 has-[textarea:focus-visible]:outline-accent-focus has-[textarea:focus-visible]:outline-solid',
            )
          : 'gap-8',
        className,
      )}
    >
      {!boxed && modeSwitch}
      <div className="relative">
        <textarea
          {...textarea}
          // While the list is open the field is the combobox of the pattern (aria-practices): it names the list and the
          // active option. Closed it is a plain textbox, as it always was.
          {...(open && {
            role: 'combobox',
            'aria-expanded': true,
            'aria-controls': listId,
            'aria-activedescendant': suggestionOptionId(listId, activeIndex),
            'aria-autocomplete': 'list',
            'aria-haspopup': 'listbox',
          })}
          ref={setRef}
          value={value}
          // Kept in the page while previewing, so its undo history survives the switch.
          hidden={mode === 'preview' && Preview !== undefined}
          onChange={(event) => {
            remember(event.currentTarget);
            changed(event.currentTarget.value);
            refreshTrigger(event.currentTarget, true);
            rememberSelection(event.currentTarget);
          }}
          onSelect={(event) => {
            remember(event.currentTarget);
            refreshTrigger(event.currentTarget, false);
            rememberSelection(event.currentTarget);
            onSelect?.(event);
          }}
          onFocus={(event) => {
            setFocused(true);
            onFocus?.(event);
          }}
          onBlur={(event) => {
            closeList();
            setFocused(false);
            onBlur?.(event);
          }}
          onCompositionStart={(event) => {
            composing.current = true;
            closeList();
            onCompositionStart?.(event);
          }}
          onCompositionEnd={(event) => {
            composing.current = false;
            refreshTrigger(event.currentTarget, true);
            onCompositionEnd?.(event);
          }}
          onKeyDown={handleKeyDown}
          onPaste={handlePaste}
          onDragOver={(event) => {
            if (attach && editable && carriesFiles(event.dataTransfer)) event.preventDefault();
          }}
          onDrop={(event) => {
            if (!attach || !editable || !carriesFiles(event.dataTransfer)) return;
            event.preventDefault();
            addFiles(Array.from(event.dataTransfer.files));
          }}
          className={cx(
            'block w-full resize-none field-sizing-content text-reading text-text-primary placeholder:text-text-tertiary disabled:text-text-disabled disabled:placeholder:text-text-disabled',
            boxed || bare
              ? cx(
                  'bg-transparent',
                  // A long text grows with the page, and its source is in a monospace face: tables and code keep their shape.
                  tall ? 'overflow-y-hidden font-mono' : 'max-h-480 overflow-y-auto',
                  // The box draws the ring. A bare field stands like the title above it: the caret says where the focus is,
                  // and forced colors still draw their outline.
                  boxed ? 'px-8 py-8 focus-visible:outline-hidden' : 'rounded-8 px-8 py-4 focus-visible:outline-hidden',
                  tall ? 'min-h-120' : 'min-h-64',
                )
              : cx(
                  'max-h-480 min-h-120 overflow-y-auto px-8 py-8',
                  textControlEdge,
                  'text-reading placeholder:text-text-tertiary',
                  'enabled:not-aria-invalid:hover:border-text-tertiary',
                  'disabled:border-border-default disabled:text-text-disabled disabled:placeholder:text-text-disabled',
                ),
          )}
        />
        {open && anchor && trigger && (
          <SuggestionList
            id={listId}
            label={listNames[trigger.kind]}
            items={items}
            active={activeIndex}
            onActiveChange={setActive}
            onPick={pick}
            style={anchor}
          />
        )}
        {toolbar && toolbarAt && (
          <FormatToolbar
            style={toolbarAt === 'docked' ? undefined : toolbarAt}
            onApply={(format) => {
              const element = elementRef.current;
              if (!element) return;
              apply(element, format(element.value, { start: element.selectionStart, end: element.selectionEnd }));
              rememberSelection(element);
            }}
          />
        )}
      </div>
      {attach && (
        <input
          ref={picker}
          type="file"
          multiple
          hidden
          onChange={(event) => {
            const files = Array.from(event.currentTarget.files ?? []);
            // The same file can be chosen again.
            event.currentTarget.value = '';
            addFiles(files);
          }}
        />
      )}
      {waiting > 0 && (
        <p role="status" className={cx('text-small text-text-secondary', boxed && 'px-12')}>
          {waiting === 1 ? 'Attaching a file…' : `Attaching ${waiting} files…`}
        </p>
      )}
      {/* Rendered only while previewing: typing never re-renders it. */}
      {mode === 'preview' && Preview && (
        <section
          id={previewId}
          aria-label="Preview"
          className={cx(
            'overflow-y-auto px-8 py-8',
            !tall && 'max-h-480',
            boxed
              ? tall
                ? 'min-h-120'
                : 'min-h-64'
              : 'min-h-120 rounded-12 border border-transparent bg-surface-raised shadow-card',
          )}
        >
          {value.trim() ? (
            <Preview headingLevel={headingLevel} onToggleTask={editable ? toggleTask : undefined}>
              {value}
            </Preview>
          ) : (
            <p className="text-reading text-text-tertiary">Nothing to preview</p>
          )}
        </section>
      )}
      {boxed && (
        <div
          className={cx(
            'flex flex-wrap items-center gap-8 p-8',
            // Under a long text the row stays at the foot of the window, so "Done" is always at hand.
            tall ? 'sticky bottom-0 rounded-b-8 border-t border-border-default bg-surface-field' : 'pt-0',
          )}
        >
          {!hideModeSwitch && modeSwitch}
          {/*
            As tall as the switch beside it, so the row is the same with or without it. It grows from its own width:
            where the switch leaves no room (a comment edited on a phone) the actions move under it together.
          */}
          <div className="ml-auto flex min-h-button min-w-0 grow flex-wrap items-center justify-end gap-8">
            {footer}
          </div>
        </div>
      )}
    </div>
  );
}

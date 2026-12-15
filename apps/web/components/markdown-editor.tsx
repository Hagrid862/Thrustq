'use client';

import {
  type ClipboardEvent,
  type ComponentPropsWithRef,
  type KeyboardEvent,
  type Ref,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { cx } from '../lib/cx';
import {
  continueList,
  type Edit,
  indentLines,
  linkOnPaste,
  mapOffset,
  type Selection,
  toggleWrap,
} from '../lib/markdown-editing';
import { matchesShortcut, type ShortcutId } from '../lib/shortcuts/definitions';
import { useFieldControl } from './field';
import type { MarkdownHeadingLevel } from './markdown';
import { MentionMarkdown } from './mention-markdown';
import { SegmentedControl } from './segmented-control';

export type MarkdownEditorMode = 'write' | 'preview';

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
   * Shows the Write / Preview switch above the field (comments). The description has none: components.md
   * draws it with no buttons and no helper line.
   */
  previewToggle?: boolean;
  /** Controlled mode; leave out to let the switch keep it. */
  mode?: MarkdownEditorMode;
  onModeChange?: (mode: MarkdownEditorMode) => void;
  /** Passed to the preview's `Markdown`. */
  headingLevel?: MarkdownHeadingLevel;
  /** Layout only, on the box around the switch and the field. */
  className?: string;
};

const modeOptions = [
  { value: 'write', label: 'Write' },
  { value: 'preview', label: 'Preview' },
] as const;

const wrappers: Partial<Record<ShortcutId, string>> = {
  'editor.bold': '**',
  'editor.italic': '_',
  'editor.code': '`',
};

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
 * #186): a native `textarea` with plain Markdown in and out. `surface/raised`, `border/input`, `radius/6`,
 * the 2 px focus ring outside, `type/reading`; min height 120, grows with its text up to 480, then scrolls.
 *
 * Keys: `⌘B` bold, `⌘I` italic, `⌘E` code, `⌘]` / `⌘[` indent (the shortcut table, `editor` scope).
 * `Enter` continues a list, a task list or a quote, and ends it on an empty item. Pasting a URL over
 * selected text makes a link. None of these edit a `readOnly` field. `Tab` moves focus (never trapped).
 * `⌘Enter` goes to `onSubmit`, `Esc` to `onEscape`. Nothing is handled while an input method composes.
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
  previewToggle = false,
  mode: modeProp,
  onModeChange,
  headingLevel,
  className,
  ref,
  onKeyDown,
  onPaste,
  onSelect,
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

  // A value from outside (a synced edit, a reset): React has written it and put the caret at the end.
  // Move the caret back to where its text went.
  useLayoutEffect(() => {
    const element = elementRef.current;
    const before = last.current;
    if (!element || value === before.text) return;
    if (document.activeElement === element) {
      const start = mapOffset(before.text, value, before.start);
      const end = Math.max(start, mapOffset(before.text, value, before.end));
      element.setSelectionRange(start, end);
      last.current = { text: value, start, end };
    } else {
      last.current = { text: value, start: element.selectionStart, end: element.selectionEnd };
    }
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

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    onKeyDown?.(event);
    const native = event.nativeEvent;
    // 229: the key belongs to an input method (Safari reports the committing `Enter` this way).
    if (event.defaultPrevented || composing.current || native.isComposing || native.keyCode === 229) return;
    const element = event.currentTarget;
    const selection = { start: element.selectionStart, end: element.selectionEnd };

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
    const edit = linkOnPaste(
      element.value,
      { start: element.selectionStart, end: element.selectionEnd },
      event.clipboardData.getData('text/plain'),
    );
    if (!edit) return;
    event.preventDefault();
    apply(element, edit);
  };

  const changeMode = (next: MarkdownEditorMode) => {
    if (modeProp === undefined) setOwnMode(next);
    onModeChange?.(next);
  };

  return (
    <div className={cx('flex min-w-0 flex-col gap-8', className)}>
      {previewToggle && (
        <SegmentedControl
          label="Editor mode"
          options={modeOptions}
          value={mode}
          onValueChange={changeMode}
          className="self-start"
        />
      )}
      <textarea
        {...textarea}
        ref={setRef}
        value={value}
        // Kept in the page while previewing, so its undo history survives the switch.
        hidden={mode === 'preview'}
        onChange={(event) => {
          remember(event.currentTarget);
          changed(event.currentTarget.value);
        }}
        onSelect={(event) => {
          remember(event.currentTarget);
          onSelect?.(event);
        }}
        onCompositionStart={(event) => {
          composing.current = true;
          onCompositionStart?.(event);
        }}
        onCompositionEnd={(event) => {
          composing.current = false;
          onCompositionEnd?.(event);
        }}
        onKeyDown={handleKeyDown}
        onPaste={handlePaste}
        className={cx(
          'block max-h-480 min-h-120 w-full resize-none overflow-y-auto px-12 py-8 field-sizing-content',
          'rounded-6 border border-border-input bg-surface-raised text-reading text-text-primary placeholder:text-text-tertiary',
          'transition-colors duration-(--motion-hover-out) ease-(--motion-hover-easing) hover:duration-(--motion-hover-in)',
          'enabled:not-aria-invalid:hover:border-text-tertiary aria-invalid:border-danger-text',
          'disabled:border-border-default disabled:text-text-disabled disabled:placeholder:text-text-disabled',
        )}
      />
      {/* Rendered only while previewing: typing never re-renders it. */}
      {mode === 'preview' && (
        <section
          id={previewId}
          aria-label="Preview"
          className="max-h-480 min-h-120 overflow-y-auto rounded-6 border border-border-default px-12 py-8"
        >
          {value.trim() ? (
            <MentionMarkdown headingLevel={headingLevel}>{value}</MentionMarkdown>
          ) : (
            <p className="text-reading text-text-tertiary">Nothing to preview</p>
          )}
        </section>
      )}
    </div>
  );
}

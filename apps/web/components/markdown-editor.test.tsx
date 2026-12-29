// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { type ComponentProps, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyEdit, linkOnPaste } from '../lib/markdown-editing';
import { registerShortcut } from '../lib/shortcuts/registry';
import { isChecked } from '../lib/testing/checked';
import { Field } from './field';
import { Markdown } from './markdown';
import { MarkdownEditor } from './markdown-editor';
import { MentionMarkdown } from './mention-markdown';

const markdownRenders = vi.hoisted(() => ({ count: 0 }));

vi.mock('./markdown', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./markdown')>();
  return {
    ...actual,
    Markdown: (props: ComponentProps<typeof actual.Markdown>) => {
      markdownRenders.count++;
      return actual.Markdown(props);
    },
  };
});

type Partial = Omit<ComponentProps<typeof MarkdownEditor>, 'value' | 'onChange'> & {
  initial?: string;
  onValue?: (value: string) => void;
};

/** A host that keeps the value in state, like the issue view will. */
function Host({ initial = '', onValue, ...rest }: Partial) {
  const [value, setValue] = useState(initial);
  return (
    <MarkdownEditor
      aria-label="Add a comment"
      value={value}
      onChange={(next) => {
        setValue(next);
        onValue?.(next);
      }}
      {...rest}
    />
  );
}

/** A host whose text another source replaces, not the person typing. */
function Replaced({ onIdle }: { onIdle: (value: string) => void }) {
  const [value, setValue] = useState('Hello');
  return (
    <>
      <MarkdownEditor aria-label="Description" value={value} onChange={setValue} onIdle={onIdle} />
      <button type="button" onClick={() => setValue('From another tab')}>
        Sync
      </button>
    </>
  );
}

/** A host whose text changes from outside, like a synced edit. */
function Remote({ next }: { next: string }) {
  const [value, setValue] = useState('Hello world');
  return (
    <>
      <MarkdownEditor aria-label="Description" value={value} onChange={setValue} />
      <button type="button" onMouseDown={(event) => event.preventDefault()} onClick={() => setValue(next)}>
        Sync
      </button>
    </>
  );
}

/** A field with a picker whose text another source replaces while it keeps the focus. */
function Synced({
  to,
  people,
}: {
  to: (value: string) => string;
  people: ComponentProps<typeof MarkdownEditor>['mentionPeople'];
}) {
  const [value, setValue] = useState('');
  return (
    <>
      <MarkdownEditor aria-label="Add a comment" value={value} onChange={setValue} mentionPeople={people} />
      <button type="button" onMouseDown={(event) => event.preventDefault()} onClick={() => setValue(to)}>
        Sync
      </button>
    </>
  );
}

const field = () => screen.getByRole<HTMLTextAreaElement>('textbox');

/** Puts the caret or selection, like a click or `Shift+arrow` would. */
function select(start: number, end = start) {
  act(() => {
    field().focus();
    field().setSelectionRange(start, end);
    fireEvent.select(field());
  });
}

const cleanups: (() => void)[] = [];

beforeEach(() => {
  markdownRenders.count = 0;
});

afterEach(() => {
  for (const unbind of cleanups.splice(0)) unbind();
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
  Reflect.deleteProperty(document, 'execCommand');
});

describe('MarkdownEditor', () => {
  it('has the accessible name from Field, with the hint as its description', () => {
    render(
      <Field label="Description" hint="Markdown">
        <MarkdownEditor value="" onChange={() => {}} placeholder="Add a description…" />
      </Field>,
    );
    const textarea = screen.getByRole('textbox', { name: 'Description' });
    expect(textarea.getAttribute('placeholder')).toBe('Add a description…');
    expect(screen.getByText('Markdown').id).toBe(textarea.getAttribute('aria-describedby'));
  });

  it('takes the composer name "Add a comment" as aria-label (accessibility.md, Issue view)', () => {
    render(<Host />);
    expect(screen.getByRole('textbox', { name: 'Add a comment' })).toBeTruthy();
  });

  it('is controlled: typing reaches onChange, plain Markdown in and out', async () => {
    const user = userEvent.setup();
    const onValue = vi.fn();
    render(<Host onValue={onValue} />);
    await user.type(field(), 'Hello **there**');
    expect(field().value).toBe('Hello **there**');
    expect(onValue).toHaveBeenLastCalledWith('Hello **there**');
  });

  it('draws the issue/description edit look: the field edge of Lurt, radius 24, min 120, max 480', () => {
    render(<Host />);
    for (const name of ['field-border', 'rounded-xl']) {
      expect(field().closest('.field-border')?.classList.contains(name)).toBe(true);
    }
    for (const name of ['min-h-30', 'max-h-120', 'text-reading']) {
      expect(field().classList.contains(name)).toBe(true);
    }
  });

  describe('⌘Enter and Esc', () => {
    it('⌘Enter calls onSubmit and stops there', async () => {
      const user = userEvent.setup();
      const onSubmit = vi.fn();
      const dialogSubmit = vi.fn();
      cleanups.push(registerShortcut('submit', dialogSubmit));
      render(<Host initial="Done" onSubmit={onSubmit} />);
      await user.click(field());
      await user.keyboard('{Control>}{Enter}{/Control}');
      expect(onSubmit).toHaveBeenCalledOnce();
      expect(dialogSubmit).not.toHaveBeenCalled();
      expect(field().value).toBe('Done');
    });

    it('without onSubmit, ⌘Enter goes on to the host (the dialog submit shortcut)', async () => {
      const user = userEvent.setup();
      const dialogSubmit = vi.fn();
      cleanups.push(registerShortcut('submit', dialogSubmit));
      render(<Host initial="Title" />);
      await user.click(field());
      await user.keyboard('{Control>}{Enter}{/Control}');
      expect(dialogSubmit).toHaveBeenCalledOnce();
    });

    it('Esc leaves the field and keeps the text, without stopping the key', async () => {
      const user = userEvent.setup();
      const seen = vi.fn();
      render(
        // biome-ignore lint/a11y/noStaticElementInteractions: listens for the key the editor lets through.
        <div onKeyDown={(event) => seen(event.key, event.defaultPrevented)}>
          <Host initial="Keep me" />
        </div>,
      );
      await user.click(field());
      await user.keyboard('{Escape}');
      expect(document.activeElement).not.toBe(field());
      expect(field().value).toBe('Keep me');
      expect(seen).toHaveBeenCalledWith('Escape', false);
    });

    it('onEscape replaces the default', async () => {
      const user = userEvent.setup();
      const onEscape = vi.fn();
      render(<Host onEscape={onEscape} />);
      await user.click(field());
      await user.keyboard('{Escape}');
      expect(onEscape).toHaveBeenCalledOnce();
      expect(document.activeElement).toBe(field());
    });

    it('a host onKeyDown that prevents the key wins', async () => {
      const user = userEvent.setup();
      const onSubmit = vi.fn();
      render(<Host onSubmit={onSubmit} onKeyDown={(event) => event.preventDefault()} />);
      await user.click(field());
      await user.keyboard('{Control>}{Enter}{/Control}');
      expect(onSubmit).not.toHaveBeenCalled();
    });
  });

  it('single-letter shortcuts never fire while typing in it', async () => {
    const user = userEvent.setup();
    const create = vi.fn();
    const status = vi.fn();
    const next = vi.fn();
    cleanups.push(registerShortcut('create-issue', create));
    cleanups.push(registerShortcut('issue.set-status', status));
    cleanups.push(registerShortcut('list.next', next));
    render(<Host />);
    await user.click(field());
    await user.keyboard('csj/');
    expect(field().value).toBe('csj/');
    for (const handler of [create, status, next]) expect(handler).not.toHaveBeenCalled();
  });

  it('Tab leaves the field: keyboard users are never trapped', async () => {
    const user = userEvent.setup();
    render(
      <>
        <Host initial="- item" />
        <button type="button">After</button>
      </>,
    );
    await user.click(field());
    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'After' }));
    expect(field().value).toBe('- item');
  });

  describe('formatting', () => {
    it('⌘B wraps the selection in bold, ⌘I in italic, ⌘E in code', async () => {
      const user = userEvent.setup();
      render(<Host initial="one two" />);
      select(0, 3);
      await user.keyboard('{Control>}b{/Control}');
      expect(field().value).toBe('**one** two');
      expect([field().selectionStart, field().selectionEnd]).toEqual([2, 5]);
      await user.keyboard('{Control>}b{/Control}');
      expect(field().value).toBe('one two');
      select(4, 7);
      await user.keyboard('{Control>}i{/Control}');
      expect(field().value).toBe('one _two_');
      select(0, 3);
      await user.keyboard('{Control>}e{/Control}');
      expect(field().value).toBe('`one` _two_');
    });

    it('uses the browser insertion (undo stack) where it exists, and reports the value once', async () => {
      const user = userEvent.setup();
      const execCommand = vi.fn((command: string, _ui: boolean, text?: string) => {
        const element = document.activeElement as HTMLTextAreaElement;
        if (command !== 'insertText' || text === undefined) return false;
        element.setRangeText(text, element.selectionStart, element.selectionEnd, 'end');
        element.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
        return true;
      });
      Object.defineProperty(document, 'execCommand', { value: execCommand, configurable: true });
      const onValue = vi.fn();
      render(<Host initial="word" onValue={onValue} />);
      select(0, 4);
      await user.keyboard('{Control>}b{/Control}');
      expect(execCommand).toHaveBeenCalledWith('insertText', false, '**word**');
      expect(field().value).toBe('**word**');
      expect(onValue.mock.calls).toEqual([['**word**']]);
      expect([field().selectionStart, field().selectionEnd]).toEqual([2, 6]);
    });

    it('falls back to setRangeText when the browser refuses the insertion', async () => {
      const user = userEvent.setup();
      Object.defineProperty(document, 'execCommand', { value: () => false, configurable: true });
      const onValue = vi.fn();
      render(<Host initial="word" onValue={onValue} />);
      select(0, 4);
      await user.keyboard('{Control>}i{/Control}');
      expect(field().value).toBe('_word_');
      expect(onValue.mock.calls).toEqual([['_word_']]);
    });

    it('⌘] and ⌘[ indent and outdent the lines', async () => {
      const user = userEvent.setup();
      render(<Host initial={'- one\n- two'} />);
      select(11);
      await user.keyboard('{Control>}]{/Control}');
      expect(field().value).toBe('- one\n  - two');
      await user.keyboard('{Control>}[[{/Control}');
      expect(field().value).toBe('- one\n- two');
    });

    it('Enter continues a list and ends it on an empty item; Shift+Enter is a plain line break', async () => {
      const user = userEvent.setup();
      render(<Host />);
      await user.click(field());
      await user.keyboard('- one{Enter}two{Enter}{Enter}after');
      expect(field().value).toBe('- one\n- two\n\nafter');
      await user.clear(field());
      await user.keyboard('1. a{Shift>}{Enter}{/Shift}b');
      expect(field().value).toBe('1. a\nb');
    });

    it('pasting a URL over selected text makes a link; any other paste is plain text', async () => {
      const user = userEvent.setup();
      render(<Host initial="See the docs" />);
      select(4, 12);
      await user.paste('https://example.com/docs');
      expect(field().value).toBe('See [the docs](https://example.com/docs)');
      await user.clear(field());
      await user.paste('<img src=x onerror=alert(1)>');
      expect(field().value).toBe('<img src=x onerror=alert(1)>');
    });

    it('pasted links render as one link, whatever brackets and parentheses the text and URL hold', () => {
      const cases: [string, string, string][] = [
        ['docs', 'https://en.wikipedia.org/wiki/Foo_(bar)', 'https://en.wikipedia.org/wiki/Foo_(bar)'],
        ['docs', 'https://example.com/a(b', 'https://example.com/a(b'],
        ['docs', 'https://example.com/a)b', 'https://example.com/a)b'],
        ['docs', 'https://example.com/a\\(b)', 'https://example.com/a\\(b)'],
        ['docs', 'https://example.com/a\\', 'https://example.com/a\\'],
        ['a [b] c', 'https://example.com/x', 'https://example.com/x'],
        ['a] b', 'http://[::1]:3000/a]b', 'http://[::1]:3000/a]b'],
      ];
      for (const [selected, url, href] of cases) {
        const edit = linkOnPaste(selected, { start: 0, end: selected.length }, url);
        expect(edit, selected).not.toBeNull();
        const source = applyEdit(selected, edit as NonNullable<typeof edit>);
        const { unmount } = render(<Markdown>{source}</Markdown>);
        const links = screen.getAllByRole('link');
        expect(links, source).toHaveLength(1);
        expect(links[0]?.textContent, source).toBe(selected);
        expect(decodeURI(links[0]?.getAttribute('href') ?? ''), source).toBe(href);
        unmount();
      }
    });

    it('changes nothing in a readOnly field: no shortcuts, list continuation or link paste', async () => {
      const user = userEvent.setup();
      const onValue = vi.fn();
      render(<Host initial={'- one\n- two'} readOnly onValue={onValue} />);
      select(0, 5);
      for (const keys of ['{Control>}b{/Control}', '{Control>}i{/Control}', '{Control>}e{/Control}']) {
        await user.keyboard(keys);
      }
      await user.keyboard('{Control>}]{/Control}');
      select(11);
      await user.keyboard('{Enter}');
      select(2, 5);
      await user.paste('https://example.com/docs');
      expect(field().value).toBe('- one\n- two');
      expect(onValue).not.toHaveBeenCalled();
    });

    it('still lets a readOnly field submit and escape, which do not edit', async () => {
      const user = userEvent.setup();
      const onSubmit = vi.fn();
      render(<Host initial="text" readOnly onSubmit={onSubmit} />);
      select(0);
      await user.keyboard('{Control>}{Enter}{/Control}');
      expect(onSubmit).toHaveBeenCalledTimes(1);
    });

    it('does nothing while an input method composes', () => {
      render(<Host initial="- one" />);
      select(5);
      fireEvent.compositionStart(field());
      fireEvent.keyDown(field(), { key: 'Enter' });
      fireEvent.keyDown(field(), { key: 'b', ctrlKey: true });
      fireEvent.compositionEnd(field());
      expect(field().value).toBe('- one');
      // Safari's committing Enter arrives after compositionend with keyCode 229.
      const commit = fireEvent.keyDown(field(), { key: 'Enter', keyCode: 229 });
      expect(commit).toBe(true);
      expect(field().value).toBe('- one');
      const enter = fireEvent.keyDown(field(), { key: 'Enter' });
      expect(enter).toBe(false);
      expect(field().value).toBe('- one\n- ');
    });
  });

  describe('a value from outside', () => {
    it('keeps the caret with its text when the change is elsewhere', () => {
      render(<Remote next="Oh, Hello world" />);
      select(5);
      act(() => screen.getByRole('button', { name: 'Sync' }).click());
      expect(field().value).toBe('Oh, Hello world');
      expect(field().selectionStart).toBe(9);
    });

    it('does not report the replaced text as idle afterwards', () => {
      vi.useFakeTimers();
      const onIdle = vi.fn();
      render(<Replaced onIdle={onIdle} />);
      fireEvent.change(field(), { target: { value: 'Hello there' } });
      act(() => screen.getByRole('button', { name: 'Sync' }).click());
      act(() => vi.advanceTimersByTime(5000));
      expect(onIdle).not.toHaveBeenCalled();
    });

    it('leaves the caret alone when the text did not change', () => {
      render(<Remote next="Hello world" />);
      select(3, 7);
      act(() => screen.getByRole('button', { name: 'Sync' }).click());
      expect([field().selectionStart, field().selectionEnd]).toEqual([3, 7]);
    });
  });

  it('onIdle fires once after a pause in typing (the autosave seam), and onBlur passes through', () => {
    vi.useFakeTimers();
    const onIdle = vi.fn();
    const onBlur = vi.fn();
    render(<Host onIdle={onIdle} idleDelay={500} onBlur={onBlur} />);
    fireEvent.change(field(), { target: { value: 'a' } });
    act(() => vi.advanceTimersByTime(300));
    fireEvent.change(field(), { target: { value: 'ab' } });
    act(() => vi.advanceTimersByTime(499));
    expect(onIdle).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(1));
    expect(onIdle.mock.calls).toEqual([['ab']]);
    fireEvent.blur(field());
    expect(onBlur).toHaveBeenCalledOnce();
  });

  describe('Write and Preview', () => {
    it('has no switch by default (the description draws none)', () => {
      render(<Host />);
      expect(screen.queryByRole('radiogroup')).toBeNull();
    });

    it('previews with the safe renderer: raw HTML and script links stay text', async () => {
      const user = userEvent.setup();
      render(
        <Host
          preview={MentionMarkdown}
          initial={'**Bold** <script>alert(1)</script> <img src=x onerror=alert(1)> [x](javascript:alert(1))'}
        />,
      );
      const group = screen.getByRole('radiogroup', { name: 'Editor mode' });
      expect(isChecked(screen.getByRole('radio', { name: 'Write' }))).toBe(true);
      await user.click(screen.getByRole('radio', { name: 'Preview' }));
      expect(isChecked(screen.getByRole('radio', { name: 'Preview' }))).toBe(true);
      const preview = screen.getByRole('region', { name: 'Preview' });
      expect(preview.querySelector('strong')?.textContent).toBe('Bold');
      expect(preview.querySelector('script, img, [onerror]')).toBeNull();
      expect(preview.querySelector('a')).toBeNull();
      expect(preview.textContent).toContain('<script>alert(1)</script>');
      // The field stays in the page, hidden, so its undo history and value survive.
      expect(screen.getByLabelText<HTMLTextAreaElement>('Add a comment', { selector: 'textarea' }).hidden).toBe(true);
      await user.click(screen.getByRole('radio', { name: 'Write' }));
      expect(screen.queryByRole('region', { name: 'Preview' })).toBeNull();
      expect(field().value).toContain('**Bold**');
      expect(group).toBeTruthy();
    });

    it('can be controlled by the host', async () => {
      const user = userEvent.setup();
      const onModeChange = vi.fn();
      render(<Host preview={MentionMarkdown} mode="preview" onModeChange={onModeChange} initial="Hi" />);
      expect(screen.getByRole('region', { name: 'Preview' }).textContent).toBe('Hi');
      await user.click(screen.getByRole('radio', { name: 'Write' }));
      expect(onModeChange).toHaveBeenCalledWith('write');
      expect(screen.getByRole('region', { name: 'Preview' })).toBeTruthy();
    });
  });

  it('never renders Markdown while writing, even in a 20,000-character description', () => {
    const long = `${'Lorem ipsum **dolor** sit amet. '.repeat(625)}`;
    expect(long.length).toBe(20_000);
    render(<Host preview={MentionMarkdown} initial={long} />);
    for (let i = 0; i < 50; i++) {
      fireEvent.change(field(), { target: { value: `${long}${'x'.repeat(i + 1)}` } });
    }
    expect(field().value.length).toBe(20_050);
    expect(markdownRenders.count).toBe(0);
    fireEvent.click(screen.getByRole('radio', { name: 'Preview' }));
    expect(markdownRenders.count).toBeGreaterThan(0);
  });

  describe('the @ picker (#438)', () => {
    const ADA = '0198a2f6-0000-7000-8000-00000000000a';
    const BEN = '0198a2f6-0000-7000-8000-00000000000b';
    const CY = '0198a2f6-0000-7000-8000-00000000000c';
    const mentionPeople = [
      { id: ADA, name: 'Ada Lovelace', email: 'ada@acme.dev' },
      { id: BEN, name: 'Ben Builder', email: 'ben@acme.dev' },
      { id: CY, name: 'Cy Adams', email: 'cy@acme.dev' },
    ];
    /** The field in any role: a textbox, or a combobox while the list is open. */
    const area = () => document.querySelector('textarea') as HTMLTextAreaElement;
    /** Puts the caret like a click would (the shared `select` finds the field as a textbox only). */
    const caretAt = (start: number, end = start) => {
      act(() => {
        area().focus();
        area().setSelectionRange(start, end);
        fireEvent.select(area());
      });
    };
    const list = () => screen.queryByRole('listbox', { name: 'People' });
    /** The words of each option, without the avatar's initials (`aria-hidden`). */
    const options = () =>
      screen.queryAllByRole('option').map((option) => {
        const copy = option.cloneNode(true) as HTMLElement;
        for (const hidden of copy.querySelectorAll('[aria-hidden]')) hidden.remove();
        return copy.textContent;
      });
    const combobox = () => screen.getByRole<HTMLTextAreaElement>('combobox', { name: 'Add a comment' });

    it('opens on @ and lists the people it is given, as a combobox that names the list and the active option', async () => {
      const user = userEvent.setup();
      render(<Host mentionPeople={mentionPeople} />);
      expect(list()).toBeNull();
      await user.type(area(), 'Hi @');
      expect(list()).toBeTruthy();
      expect(options()).toEqual(['Ada Lovelaceada@acme.dev', 'Ben Builderben@acme.dev', 'Cy Adamscy@acme.dev']);
      const box = combobox();
      expect(box.getAttribute('aria-expanded')).toBe('true');
      expect(box.getAttribute('aria-controls')).toBe(list()?.id);
      expect(box.getAttribute('aria-autocomplete')).toBe('list');
      expect(box.getAttribute('aria-haspopup')).toBe('listbox');
      const [first, second] = screen.getAllByRole('option');
      expect(box.getAttribute('aria-activedescendant')).toBe(first?.id);
      expect(first?.getAttribute('aria-selected')).toBe('true');
      expect(second?.getAttribute('aria-selected')).toBe('false');
      // The focus never leaves the field.
      expect(document.activeElement).toBe(box);
    });

    it('is a plain textbox when closed, and without people there is no picker at all', async () => {
      const user = userEvent.setup();
      const { unmount } = render(<Host mentionPeople={mentionPeople} />);
      await user.type(area(), 'Hi @a');
      expect(combobox()).toBeTruthy();
      await user.keyboard('{Escape}');
      expect(screen.getByRole('textbox', { name: 'Add a comment' }).getAttribute('aria-expanded')).toBeNull();
      unmount();
      render(<Host />);
      await user.type(area(), 'Hi @a');
      expect(list()).toBeNull();
      cleanup();
      render(<Host mentionPeople={[]} />);
      await user.type(area(), 'Hi @a');
      expect(list()).toBeNull();
    });

    it('opens when the people arrive after the @ was typed, with no further keystroke', async () => {
      const user = userEvent.setup();
      const { rerender } = render(<Host mentionPeople={[]} />);
      await user.type(area(), 'Hi @b');
      expect(list()).toBeNull();
      rerender(<Host mentionPeople={mentionPeople} />);
      expect(options()).toEqual(['Ben Builderben@acme.dev']);
      await user.keyboard('{Enter}');
      expect(area().value).toBe(`Hi [@Ben Builder](mention:${BEN}) `);
    });

    it('closes when the text it was opened for is replaced from outside: Enter is a new line again', async () => {
      const user = userEvent.setup();
      render(<Synced people={mentionPeople} to={() => 'hello world'} />);
      await user.type(area(), '@b');
      expect(list()).toBeTruthy();
      await user.click(screen.getByRole('button', { name: 'Sync' }));
      expect(document.activeElement).toBe(area());
      expect(list()).toBeNull();
      await user.keyboard('{Enter}');
      expect(area().value).toBe('hello world\n');
    });

    it('stays on its @ when the text changes elsewhere from outside, also when it was closed with Esc', async () => {
      const user = userEvent.setup();
      render(<Synced people={mentionPeople} to={(value) => `Then. ${value}`} />);
      await user.type(area(), 'Hi @b');
      await user.click(screen.getByRole('button', { name: 'Sync' }));
      expect(options()).toEqual(['Ben Builderben@acme.dev']);
      await user.keyboard('{Escape}');
      await user.click(screen.getByRole('button', { name: 'Sync' }));
      await user.keyboard('e');
      expect(list()).toBeNull();
      await user.type(area(), ' and @');
      await user.keyboard('{Enter}');
      expect(area().value).toBe(`Then. Then. Hi @be and [@Ada Lovelace](mention:${ADA}) `);
    });

    it('closes when the field turns read-only: Enter inserts nothing', async () => {
      const user = userEvent.setup();
      const { rerender } = render(<Host mentionPeople={mentionPeople} />);
      await user.type(area(), 'Hi @b');
      expect(list()).toBeTruthy();
      rerender(<Host mentionPeople={mentionPeople} readOnly />);
      expect(list()).toBeNull();
      await user.keyboard('{Enter}');
      expect(area().value).toBe('Hi @b');
    });

    it('stays closed after Esc pressed before the people arrived, which is still the editor’s own Esc', async () => {
      const user = userEvent.setup();
      const onEscape = vi.fn();
      const { rerender } = render(<Host mentionPeople={[]} onEscape={onEscape} />);
      await user.type(area(), 'Hi @b');
      await user.keyboard('{Escape}');
      expect(onEscape).toHaveBeenCalledTimes(1);
      rerender(<Host mentionPeople={mentionPeople} onEscape={onEscape} />);
      expect(list()).toBeNull();
    });

    it('filters as the person types, and closes when nobody matches', async () => {
      const user = userEvent.setup();
      render(<Host mentionPeople={mentionPeople} />);
      await user.type(area(), '@ad');
      expect(options().map((text) => text?.slice(0, 8))).toEqual(['Ada Love', 'Cy Adams']);
      await user.type(combobox(), 'a ');
      expect(options()).toHaveLength(1);
      await user.type(combobox(), 'zzz');
      expect(list()).toBeNull();
      // Back to a name: it opens again.
      await user.keyboard('{Backspace}{Backspace}{Backspace}');
      expect(list()).toBeTruthy();
    });

    it('works with the keyboard alone: arrows choose, Enter writes [@Name](mention:id) and a space', async () => {
      const user = userEvent.setup();
      const onValue = vi.fn();
      render(<Host mentionPeople={mentionPeople} onValue={onValue} />);
      await user.type(area(), 'Hi @');
      await user.keyboard('{ArrowDown}');
      expect(combobox().getAttribute('aria-activedescendant')).toBe(screen.getAllByRole('option')[1]?.id);
      await user.keyboard('{ArrowDown}{ArrowDown}');
      // Wraps from the last to the first.
      expect(combobox().getAttribute('aria-activedescendant')).toBe(screen.getAllByRole('option')[0]?.id);
      await user.keyboard('{ArrowUp}{ArrowUp}{Enter}');
      expect(area().value).toBe(`Hi [@Ben Builder](mention:${BEN}) `);
      expect(onValue).toHaveBeenLastCalledWith(`Hi [@Ben Builder](mention:${BEN}) `);
      expect(list()).toBeNull();
      // The caret is after the mention, so the person goes on typing.
      await user.type(area(), 'please look');
      expect(area().value).toBe(`Hi [@Ben Builder](mention:${BEN}) please look`);
    });

    it('inserts the best match for what was typed, and keeps the text after the caret', async () => {
      const user = userEvent.setup();
      render(<Host mentionPeople={mentionPeople} initial="Thanks ! Bye" />);
      caretAt(7);
      await user.keyboard('@ada lo{Enter}');
      expect(area().value).toBe(`Thanks [@Ada Lovelace](mention:${ADA}) ! Bye`);
    });

    it('closes with Esc and only the list: the field keeps its text, onEscape is not called, and it stays closed', async () => {
      const user = userEvent.setup();
      const onEscape = vi.fn();
      const onKeyDown = vi.fn();
      render(<Host mentionPeople={mentionPeople} onEscape={onEscape} />);
      const watch = (event: Event) => (event as globalThis.KeyboardEvent).key === 'Escape' && onKeyDown(event);
      document.addEventListener('keydown', watch);
      await user.type(area(), 'Hi @a');
      await user.keyboard('{Escape}');
      expect(list()).toBeNull();
      expect(onEscape).not.toHaveBeenCalled();
      // The key stopped at the field, so a dialog around it never sees it.
      expect(onKeyDown).not.toHaveBeenCalled();
      expect(area().value).toBe('Hi @a');
      expect(document.activeElement).toBe(area());
      await user.keyboard('d');
      expect(list()).toBeNull();
      // A second Esc is the editor's own again.
      await user.keyboard('{Escape}');
      expect(onEscape).toHaveBeenCalledTimes(1);
      // A new @ opens it again.
      await user.type(area(), ' @');
      expect(list()).toBeTruthy();
      document.removeEventListener('keydown', watch);
    });

    it('does not take Enter, ⌘Enter or Esc when closed', async () => {
      const user = userEvent.setup();
      const onSubmit = vi.fn();
      const onEscape = vi.fn();
      render(<Host mentionPeople={mentionPeople} onSubmit={onSubmit} onEscape={onEscape} />);
      await user.type(area(), 'a@b.co');
      await user.keyboard('{Enter}');
      expect(area().value).toBe('a@b.co\n');
      await user.keyboard('{Escape}');
      expect(onEscape).toHaveBeenCalledTimes(1);
      await user.type(area(), '@');
      expect(list()).toBeTruthy();
      // ⌘Enter sends while the list is open; Enter would have inserted.
      await user.keyboard('{Control>}{Enter}{/Control}');
      expect(onSubmit).toHaveBeenCalledTimes(1);
      expect(area().value).toBe('a@b.co\n@');
    });

    it('does not open in a read-only field, in preview, or while an input method composes', async () => {
      const user = userEvent.setup();
      const { unmount } = render(<Host mentionPeople={mentionPeople} readOnly initial="Hi " />);
      area().focus();
      area().setSelectionRange(3, 3);
      fireEvent.change(area(), { target: { value: 'Hi @' } });
      expect(list()).toBeNull();
      unmount();

      render(<Host mentionPeople={mentionPeople} preview={MentionMarkdown} />);
      await user.type(area(), '@');
      expect(list()).toBeTruthy();
      await user.click(screen.getByRole('radio', { name: 'Preview' }));
      expect(list()).toBeNull();
      cleanup();

      render(<Host mentionPeople={mentionPeople} />);
      area().focus();
      fireEvent.compositionStart(area());
      fireEvent.change(area(), { target: { value: '@' } });
      expect(list()).toBeNull();
      fireEvent.compositionEnd(area());
      expect(list()).toBeTruthy();
    });

    it('closes when focus leaves the field or the caret moves away from the @', async () => {
      const user = userEvent.setup();
      render(
        <>
          <Host mentionPeople={mentionPeople} initial="one two" />
          <button type="button">Elsewhere</button>
        </>,
      );
      caretAt(4);
      await user.keyboard('@');
      expect(list()).toBeTruthy();
      caretAt(0);
      expect(list()).toBeNull();
      caretAt(5);
      expect(list()).toBeTruthy();
      await user.click(screen.getByRole('button', { name: 'Elsewhere' }));
      expect(list()).toBeNull();
    });

    it('picks with the mouse without taking focus from the field', async () => {
      const user = userEvent.setup();
      const onBlur = vi.fn();
      render(<Host mentionPeople={mentionPeople} onBlur={onBlur} />);
      await user.type(area(), '@c');
      await user.click(screen.getByRole('option', { name: /Cy Adams/ }));
      expect(area().value).toBe(`[@Cy Adams](mention:${CY}) `);
      expect(onBlur).not.toHaveBeenCalled();
      expect(document.activeElement).toBe(area());
    });

    it('undoes with one step: the insertion goes through the browser, like typing', async () => {
      const user = userEvent.setup();
      const exec = vi.fn((_command: string, _ui?: boolean, value?: string) => {
        const element = area();
        element.setRangeText(value ?? '', element.selectionStart, element.selectionEnd, 'end');
        fireEvent.input(element);
        return true;
      });
      Object.defineProperty(document, 'execCommand', { configurable: true, value: exec });
      render(<Host mentionPeople={mentionPeople} />);
      await user.type(area(), '@ada');
      exec.mockClear();
      await user.keyboard('{Enter}');
      expect(exec).toHaveBeenCalledWith('insertText', false, `[@Ada Lovelace](mention:${ADA}) `);
    });
  });
});

describe('MarkdownEditor attachments (#701)', () => {
  afterEach(cleanup);

  const field = () => screen.getByRole('textbox', { name: 'Add a comment' }) as HTMLTextAreaElement;
  const shot = new File(['x'], 'shot.png', { type: 'image/png' });
  const paste = (files: File[]) =>
    fireEvent.paste(field(), { clipboardData: { files, types: ['Files'], getData: () => '' } });

  it('uploads a pasted file and puts its Markdown where the caret was, though the text was typed into since', async () => {
    let done: (markdown: string) => void = () => {};
    const attach = vi.fn(() => new Promise<string>((resolve) => (done = resolve)));
    const onUploading = vi.fn();
    const user = userEvent.setup();
    render(<Host initial="Hello" attach={attach} onUploadingChange={onUploading} />);
    field().focus();
    field().setSelectionRange(5, 5);
    paste([shot]);

    await vi.waitFor(() => expect(attach).toHaveBeenCalledWith(shot));
    expect(screen.getByText('Attaching a file…')).toBeDefined();
    expect(onUploading).toHaveBeenLastCalledWith(true);
    await user.type(field(), 'Say: ', { initialSelectionStart: 0, initialSelectionEnd: 0 });
    await act(async () => done('![shot](/api/attachments/1)'));

    expect(field().value).toBe('Say: Hello\n\n![shot](/api/attachments/1)\n');
    expect(screen.queryByText('Attaching a file…')).toBeNull();
    expect(onUploading).toHaveBeenLastCalledWith(false);
  });

  it('leaves the caret with what was typed while the file was on its way', async () => {
    let done: (markdown: string) => void = () => {};
    const attach = vi.fn(() => new Promise<string>((resolve) => (done = resolve)));
    const user = userEvent.setup();
    render(<Host attach={attach} />);
    field().focus();
    paste([shot]);
    await vi.waitFor(() => expect(attach).toHaveBeenCalled());
    await user.keyboard('This crashes when');
    await act(async () => done('![shot](x)'));
    await user.keyboard(' I click');
    expect(field().value).toBe('![shot](x)\n\nThis crashes when I click');
  });

  it('refuses a file let go beside the field, so the page stays', () => {
    render(<Host attach={vi.fn()} />);
    const dataTransfer = { files: [shot], types: ['Files'], dropEffect: 'copy' };
    expect(fireEvent.dragOver(document.body, { dataTransfer })).toBe(false);
    expect(dataTransfer.dropEffect).toBe('none');
    expect(fireEvent.drop(document.body, { dataTransfer })).toBe(false);
    expect(fireEvent.drop(document.body, { dataTransfer: { types: ['text/plain'] } })).toBe(true);
  });

  it('adds dropped files one after another, in order, and leaves out one that failed', async () => {
    const attach = vi.fn(async (file: File) => (file.name === 'bad' ? null : `[${file.name}](x)`));
    render(<Host attach={attach} />);
    const files = [new File(['1'], 'one'), new File(['2'], 'bad'), new File(['3'], 'two')];
    fireEvent.drop(field(), { dataTransfer: { files, types: ['Files'] } });
    await vi.waitFor(() => expect(field().value).toBe('[one](x)\n\n[two](x)\n'));
  });

  it('takes no files without somewhere to send them, or when it is read only', () => {
    const attach = vi.fn();
    render(<Host attach={attach} readOnly />);
    paste([shot]);
    fireEvent.drop(field(), { dataTransfer: { files: [shot], types: ['Files'] } });
    expect(attach).not.toHaveBeenCalled();
  });

  it('opens the file dialog from the "/" menu, and offers it only with somewhere to send', async () => {
    const user = userEvent.setup();
    const click = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(() => {});
    render(<Host attach={vi.fn()} />);
    await user.type(field(), '/attach');
    await user.click(screen.getByRole('option', { name: /Attach a file/ }));
    expect(click).toHaveBeenCalledOnce();
    expect(field().value).toBe('');
    click.mockRestore();

    cleanup();
    render(<Host />);
    await user.type(field(), '/attach');
    expect(screen.queryByRole('option', { name: /Attach a file/ })).toBeNull();
  });
});

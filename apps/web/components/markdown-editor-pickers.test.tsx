// @vitest-environment jsdom

// The `/` menu, the `#` and `:` pickers, the formatting toolbar and strikethrough of the Markdown editor (#698).

import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { commandEdit, insertBlock, insertLink, toggleLines } from '../lib/editor/commands';
import { loadEmoji, matchEmoji } from '../lib/editor/emoji';
import type { IssueOption } from '../lib/editor/issue-options';
import { triggerAt } from '../lib/editor/triggers';
import { applyEdit } from '../lib/markdown-editing';
import { Markdown } from './markdown';
import { MarkdownEditor } from './markdown-editor';

afterEach(cleanup);

const issues: IssueOption[] = [{ key: 'WEB-42', title: 'Ship the editor', status: 'todo', statusName: 'Todo' }];
const findIssues = (query: string) =>
  issues.filter((issue) => `${issue.key} ${issue.title}`.toLowerCase().includes(query.toLowerCase()));
const people = [{ id: '00000000-0000-4000-8000-000000000001', name: 'Ada' }];

function Field({ start = '' }: { start?: string }) {
  const [value, setValue] = useState(start);
  return (
    <MarkdownEditor
      aria-label="Text"
      value={value}
      onChange={setValue}
      mentionPeople={people}
      findIssues={findIssues}
      preview={Markdown}
    />
  );
}

async function type(text: string, start = '') {
  const user = userEvent.setup();
  render(<Field start={start} />);
  const field = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Text' });
  await user.click(field);
  if (text) await user.keyboard(text);
  return { user, field };
}

/** The text with `|` where the caret is, or `[ ]` around the selection. */
const at = (text: string) => {
  const caret = text.indexOf('|');
  return { text: text.replace('|', ''), selection: { start: caret, end: caret } };
};

describe('what opens a list', () => {
  const kinds = ['issue', 'emoji', 'command'] as const;
  const found = (marked: string) => {
    const { text, selection } = at(marked);
    return triggerAt(text, selection, kinds)?.kind ?? null;
  };

  it('is its character after a space or at the start, and never in code', () => {
    expect(found('#web|')).toBe('issue');
    expect(found('see :sm|')).toBe('emoji');
    expect(found('/|')).toBe('command');
    expect(found('x\n/task li|')).toBe('command');
    for (const plain of [
      '# Heading|',
      '##|',
      'a#web|',
      ':)|',
      ':s|',
      'at 12:30|',
      'http://ab|',
      'and / or|',
      '```\n#web|',
      '`/he|',
    ]) {
      expect(found(plain), plain).toBeNull();
    }
  });
});

describe('blocks', () => {
  const lines = (marked: string, format: Parameters<typeof toggleLines>[2]) => {
    const { text, selection } = at(marked);
    return applyEdit(text, toggleLines(text, selection, format));
  };

  it('mark the lines of the selection, change one mark for another and take it off', () => {
    expect(lines('one|', 'heading2')).toBe('## one');
    expect(lines('## one|', 'bullet')).toBe('- one');
    expect(lines('- one|', 'bullet')).toBe('one');
    expect(lines('  - one|', 'task')).toBe('  - [ ] one');
    const text = 'one\ntwo';
    expect(applyEdit(text, toggleLines(text, { start: 0, end: 7 }, 'numbered'))).toBe('1. one\n2. two');
    expect(applyEdit('- one', toggleLines('- one', { start: 0, end: 5 }, 'quote'))).toBe('> - one');
  });

  it('put a block on lines of its own, apart from what stands around it', () => {
    expect(applyEdit('above', insertBlock('above', { start: 5, end: 5 }, 'divider'))).toBe('above\n\n---\n');
    expect(applyEdit('a\n\nb', insertBlock('a\n\nb', { start: 2, end: 2 }, 'table'))).toBe(
      'a\n\n| Column | Column |\n| --- | --- |\n|  |  |\n\nb',
    );
    expect(applyEdit('x = 1', insertBlock('x = 1', { start: 0, end: 5 }, 'code'))).toBe('```\nx = 1\n```');
  });

  it('make the selection a link with the address selected', () => {
    const edit = insertLink('see [1]', { start: 4, end: 7 });
    expect(applyEdit('see [1]', edit)).toBe('see [\\[1\\]](url)');
    expect(applyEdit('see [1]', edit).slice(edit.selection.start, edit.selection.end)).toBe('url');
  });

  it('keep a list or heading inside the quote it is in', () => {
    const text = '> - [ ] a';
    const all = { start: 0, end: text.length };
    expect(applyEdit(text, toggleLines(text, all, 'task'))).toBe('> a');
    expect(applyEdit(text, toggleLines(text, all, 'bullet'))).toBe('> - a');
    expect(applyEdit(text, toggleLines(text, all, 'heading2'))).toBe('> ## a');
    expect(applyEdit(text, toggleLines(text, all, 'quote'))).toBe('- [ ] a');
    expect(applyEdit('> a\n>\n> b', toggleLines('> a\n>\n> b', { start: 0, end: 9 }, 'numbered'))).toBe(
      '> 1. a\n>\n> 2. b',
    );
  });

  it('take the fences off code that is in a block already', () => {
    const code = (text: string, start: number, end: number) =>
      applyEdit(text, insertBlock(text, { start, end }, 'code'));
    expect(code('a\n```ts\nx\ny\n```\nb', 8, 9)).toBe('a\nx\ny\nb');
    expect(code('```\nx\n```', 0, 9)).toBe('x');
    expect(code('```\n```', 0, 7)).toBe('');
    // A selection that reaches past a block is wrapped whole, in a longer fence.
    expect(code('a\n```\nx\n```', 0, 11)).toBe('````\na\n```\nx\n```\n````');
  });

  it('take the place of the `/query`', () => {
    const text = 'buy milk /task';
    expect(applyEdit(text, commandEdit(text, 9, 14, 'task'))).toBe('- [ ] buy milk ');
  });
});

describe('the / menu', () => {
  it('runs a command with the keyboard', async () => {
    const { user, field } = await type('/head');
    expect(screen.getByRole('listbox', { name: 'Commands' })).toBeTruthy();
    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual([
      'Heading 1#',
      'Heading 2##',
      'Heading 3###',
    ]);
    await user.keyboard('{ArrowDown}{Enter}Title');
    expect(field.value).toBe('## Title');
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('closes on Esc and leaves the text', async () => {
    const { user, field } = await type('/quo');
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(document.activeElement).toBe(field);
    expect(field.value).toBe('/quo');
  });

  it('opens the list of people or of emoji it asked for', async () => {
    const { user } = await type('/mention');
    await user.keyboard('{Enter}');
    expect(screen.getByRole('listbox', { name: 'People' })).toBeTruthy();
  });
});

describe('the # picker', () => {
  it('writes the key of the issue and a space', async () => {
    const { user, field } = await type('see #ship');
    const option = screen.getByRole('option', { name: /WEB-42 Ship the editor/ });
    expect(screen.getByRole('listbox', { name: 'Issues' }).contains(option)).toBe(true);
    await user.keyboard('{Enter}');
    expect(field.value).toBe('see WEB-42 ');
  });

  it('says the status of each issue', async () => {
    await type('#ship');
    expect(screen.getByRole('option', { name: /^Todo, ?WEB-42 Ship the editor$/ })).toBeTruthy();
  });

  it('takes a number followed by words as prose', async () => {
    const { field } = await type('we are #4 in{Enter}it');
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(field.value).toBe('we are #4 in\nit');
  });

  it('leaves a heading alone', async () => {
    const { field } = await type('# ship');
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(field.value).toBe('# ship');
  });
});

describe('a caret beside text already there', () => {
  it('opens no list, so Enter is a new line', async () => {
    for (const text of ['see /table', 'fixed #ship', 'ok :rocke']) {
      const { user, field } = await type('', text);
      field.setSelectionRange(text.length, text.length);
      await user.keyboard('{ArrowLeft}{ArrowRight}');
      expect(screen.queryByRole('listbox'), text).toBeNull();
      await user.keyboard('{Enter}');
      expect(field.value).toBe(`${text}\n`);
      cleanup();
    }
  });

  it('opens one when the person goes on typing', async () => {
    const { user, field } = await type('', 'fixed #shi');
    field.setSelectionRange(field.value.length, field.value.length);
    await user.keyboard('p');
    expect(screen.getByRole('listbox', { name: 'Issues' })).toBeTruthy();
  });
});

describe('the : picker', () => {
  it('puts the emoji in', async () => {
    const { user, field } = await type('ok :rocke');
    await waitFor(() => expect(screen.getByRole('listbox', { name: 'Emoji' })).toBeTruthy());
    await user.keyboard('{Enter}');
    expect(field.value).toBe('ok 🚀');
  });

  it('turns a whole name with its closing colon into the emoji', async () => {
    const { user, field } = await type(':smil');
    await screen.findByRole('listbox', { name: 'Emoji' });
    await user.keyboard('e:');
    expect(field.value).toBe('😄');
  });

  it('keeps the name as typed once the list was closed', async () => {
    const { user, field } = await type(':smile');
    await screen.findByRole('listbox', { name: 'Emoji' });
    await user.keyboard('{Escape}:');
    expect(field.value).toBe(':smile:');
  });

  it('finds by the start of a name first', async () => {
    const list = await loadEmoji();
    expect(matchEmoji(list, '+1')[0]?.emoji).toBe('👍');
    expect(matchEmoji(list, 'heart')[0]?.name).toBe('heart');
    expect(matchEmoji(list, 'zzzz')).toEqual([]);
  });
});

describe('formatting', () => {
  it('strikes through with the shortcut', async () => {
    const { user, field } = await type('', 'old');
    field.setSelectionRange(0, 3);
    await user.keyboard('{Control>}{Shift>}X{/Shift}{/Control}');
    expect(field.value).toBe('~~old~~');
  });

  it('has a toolbar by selected text only, which keeps the field and its selection', async () => {
    const { user, field } = await type('', 'word');
    expect(screen.queryByRole('toolbar')).toBeNull();
    await user.tripleClick(field);
    const toolbar = await screen.findByRole('toolbar', { name: 'Formatting' });
    expect(toolbar).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Bold' }));
    expect(field.value).toBe('**word**');
    expect(document.activeElement).toBe(field);
    await user.click(screen.getByRole('button', { name: 'Task list' }));
    expect(field.value).toBe('- [ ] **word**');
  });
});

describe('the preview', () => {
  it('ticks a box in the text being written', async () => {
    const { user, field } = await type('', '- [ ] one');
    await user.click(screen.getByRole('radio', { name: 'Preview' }));
    await user.click(screen.getByRole('checkbox', { name: 'one' }));
    expect(field.value).toBe('- [x] one');
  });
});

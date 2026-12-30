import { describe, expect, it } from 'vitest';
import { applyEdit } from '../markdown-editing';
import { attachmentEdit, carriesFiles, pastedFiles } from './insert';

const LINK = '![a.png](/api/attachments/x)';
const put = (text: string, at: number) => applyEdit(text, attachmentEdit(text, at, LINK));

describe('attachmentEdit', () => {
  it('gives the file a paragraph of its own, with the caret on the line after it', () => {
    expect(put('', 0)).toBe(`${LINK}\n`);
    expect(put('Hello', 5)).toBe(`Hello\n\n${LINK}\n`);
    expect(put('Hello\n', 6)).toBe(`Hello\n\n${LINK}\n`);
    expect(put('one\n\ntwo', 5)).toBe(`one\n\n${LINK}\n\ntwo`);
    expect(put('one\ntwo', 3)).toBe(`one\n\n${LINK}\n\ntwo`);
    const edit = attachmentEdit('Hello', 5, LINK);
    expect(edit.selection).toEqual({ start: 5 + edit.insert.length, end: 5 + edit.insert.length });
  });
});

const transfer = (files: File[], text = '', types = ['Files']) =>
  ({ files, types, getData: () => text }) as unknown as DataTransfer;

describe('pastedFiles', () => {
  const file = new File(['x'], 'shot.png', { type: 'image/png' });

  it('takes a screenshot or a copied file', () => {
    expect(pastedFiles(transfer([file]))).toEqual([file]);
    expect(pastedFiles(transfer([file], 'shot.png'))).toEqual([file]);
    expect(pastedFiles(transfer([file], '/Users/ana/shot.png'))).toEqual([file]);
  });

  it('leaves a paste with text of its own as text', () => {
    expect(pastedFiles(transfer([file], 'A paragraph from a document'))).toEqual([]);
    expect(pastedFiles(transfer([], 'text'))).toEqual([]);
  });
});

describe('carriesFiles', () => {
  it('tells files from a dragged selection', () => {
    expect(carriesFiles(transfer([], '', ['Files']))).toBe(true);
    expect(carriesFiles(transfer([], 'text', ['text/plain']))).toBe(false);
    expect(carriesFiles(null)).toBe(false);
  });
});

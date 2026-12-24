// Putting attached files into a Markdown text (#701). Without the DOM, and small: the editor loads with every page.

import type { Edit } from '../markdown-editing';

/** The most files one paste or drop takes. */
export const FILES_AT_ONCE = 10;

/** Puts a file's Markdown at `at`, in a paragraph of its own, and leaves the caret on the line after it. */
export function attachmentEdit(text: string, at: number, markdown: string): Edit {
  const before = text.slice(0, at);
  const after = text.slice(at);
  const lead = before === '' || before.endsWith('\n\n') ? '' : before.endsWith('\n') ? '\n' : '\n\n';
  const tail = after === '' ? '\n' : after.startsWith('\n\n') ? '' : after.startsWith('\n') ? '\n' : '\n\n';
  const insert = `${lead}${markdown}${tail}`;
  const caret = at + insert.length;
  return { start: at, end: at, insert, selection: { start: caret, end: caret } };
}

/**
 * The files of a paste that are meant as files: a screenshot or a copied file. A paste that also carries text of its
 * own (from a document or a web page, with a picture of it) is left as text.
 */
export function pastedFiles(data: DataTransfer): File[] {
  const files = Array.from(data.files ?? []);
  if (files.length === 0) return [];
  const text = data.getData('text/plain').trim();
  // A copied file brings its name along as text.
  return text === '' || files.some((file) => text.endsWith(file.name)) ? files : [];
}

/** Whether what is dragged over is files, not a selection or a link. */
export const carriesFiles = (data: DataTransfer | null): boolean => data?.types.includes('Files') ?? false;

'use client';

import {
  IconBlockquote,
  IconBold,
  IconCode,
  IconHeading,
  IconItalic,
  IconLink,
  IconList,
  IconListCheck,
  IconListNumbers,
  IconSourceCode,
  IconStrikethrough,
} from '@tabler/icons-react';
import type { CSSProperties } from 'react';
import { cx } from '../lib/cx';
import { insertBlock, insertLink, toggleLines } from '../lib/editor/commands';
import { type Edit, type Selection, toggleWrap } from '../lib/markdown-editing';
import type { ShortcutId } from '../lib/shortcuts/definitions';
import { IconButton } from './icon-button';
import { overlaySurface } from './overlay';

type Action = {
  label: string;
  icon: typeof IconBold;
  shortcut?: ShortcutId;
  edit: (text: string, selection: Selection) => Edit;
};

const wrap = (marker: string) => (text: string, selection: Selection) => toggleWrap(text, selection, marker);

const actions: readonly Action[] = [
  { label: 'Heading', icon: IconHeading, edit: (text, selection) => toggleLines(text, selection, 'heading2') },
  { label: 'Bold', icon: IconBold, shortcut: 'editor.bold', edit: wrap('**') },
  { label: 'Italic', icon: IconItalic, shortcut: 'editor.italic', edit: wrap('_') },
  { label: 'Strikethrough', icon: IconStrikethrough, shortcut: 'editor.strikethrough', edit: wrap('~~') },
  { label: 'Code', icon: IconCode, shortcut: 'editor.code', edit: wrap('`') },
  { label: 'Link', icon: IconLink, edit: insertLink },
  { label: 'Quote', icon: IconBlockquote, edit: (text, selection) => toggleLines(text, selection, 'quote') },
  { label: 'Bulleted list', icon: IconList, edit: (text, selection) => toggleLines(text, selection, 'bullet') },
  {
    label: 'Numbered list',
    icon: IconListNumbers,
    edit: (text, selection) => toggleLines(text, selection, 'numbered'),
  },
  { label: 'Task list', icon: IconListCheck, edit: (text, selection) => toggleLines(text, selection, 'task') },
  { label: 'Code block', icon: IconSourceCode, edit: (text, selection) => insertBlock(text, selection, 'code') },
];

type Props = {
  onApply: (edit: (text: string, selection: Selection) => Edit) => void;
  /** Where it floats by the selection. Without it, it is a row of its own under the text. */
  style?: CSSProperties;
};

/**
 * The formatting toolbar (#698): floats by the selected text, so a field with nothing selected has no buttons
 * (components.md, `issue/description`). It never takes focus: a press keeps the field and its selection, and the keys
 * for the same are the shortcuts and the `/` menu, so its buttons are not tab stops.
 */
export function FormatToolbar({ onApply, style }: Props) {
  return (
    <div
      role="toolbar"
      aria-label="Formatting"
      onMouseDown={(event) => event.preventDefault()}
      style={style}
      // In its own row it wraps: a phone is too narrow for all the buttons, and none may be out of sight.
      className={cx(
        overlaySurface,
        'z-10 flex max-w-full gap-2 p-4',
        style ? 'absolute overflow-x-auto' : 'mx-8 mb-8 flex-wrap',
      )}
    >
      {actions.map((action) => (
        <IconButton
          key={action.label}
          icon={action.icon}
          label={action.label}
          shortcut={action.shortcut}
          size="small"
          tabIndex={-1}
          className="shrink-0"
          onClick={() => onApply(action.edit)}
        />
      ))}
    </div>
  );
}

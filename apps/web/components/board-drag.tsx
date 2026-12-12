'use client';

import { Accessibility, PointerActivationConstraints } from '@dnd-kit/dom';
import { type DragDropProvider, PointerSensor } from '@dnd-kit/react';
import type { ComponentProps } from 'react';
import { dropTargetStatus, isDragData, statusToSet } from '../lib/board/drag';
import { statusNames } from './status-icon';

type Announcements = NonNullable<NonNullable<ConstructorParameters<typeof Accessibility>[1]>['announcements']>;
type Plugins = Exclude<NonNullable<ComponentProps<typeof DragDropProvider>['plugins']>, (...args: never[]) => unknown>;

/**
 * What a screen reader hears while a card is dragged (accessibility.md, Board), through the drag library's polite
 * live region: "Picked up WEB-42", "Over In Review", "Moved WEB-42 to In Review". Moving over a status is debounced by
 * the library, so a fast drag across the columns is not read out step by step.
 */
export const dragAnnouncements: Announcements = {
  dragstart({ operation: { source } }) {
    return isDragData(source?.data) ? `Picked up ${source.data.key}.` : undefined;
  },
  dragover({ operation: { source, target } }) {
    if (!isDragData(source?.data)) return undefined;
    const status = dropTargetStatus(target?.data);
    return status === null ? 'Not over a status.' : `Over ${statusNames[status]}.`;
  },
  dragend({ operation: { source, target }, canceled }) {
    const data = source?.data;
    if (!isDragData(data)) return undefined;
    const status = canceled ? null : statusToSet(data, target?.data);
    if (status !== null) return `Moved ${data.key} to ${statusNames[status]}.`;
    return `${canceled ? 'Move canceled. ' : ''}${data.key} stays in ${statusNames[data.status]}.`;
  },
};

/** Read with each card: what dragging it does, with a pointer or the keyboard (#191, `useKeyboardDrag`). */
const instructions = {
  draggable:
    'Press Space to pick the card up, the left and right arrows to choose a status and Space to drop it. Escape cancels.',
};

/**
 * The pointer (mouse, touch and pen) starts a drag. The library's own keyboard sensor stays off: the board has its own
 * keyboard drag (#191), which picks the status by column rather than moving by pixels, and `Enter` opens the issue.
 * A mouse or pen drags after moving 5 px, so a plain click still opens the issue. A finger must hold 250 ms first, or
 * scrolling the board would pick cards up. The library's rule that an interactive element is not a handle is off:
 * the card's link covers the whole card, so the link is the card.
 */
export const dragSensors = [
  PointerSensor.configure({
    activationConstraints: (event) =>
      event.pointerType === 'touch'
        ? [new PointerActivationConstraints.Delay({ value: 250, tolerance: 5 })]
        : [new PointerActivationConstraints.Distance({ value: 5 })],
    preventActivation: () => false,
  }),
];

/** The library's defaults with our announcements and instructions. Defined once: a new array would rebuild the plugins. */
export const dragPlugins = (defaults: Plugins): Plugins => [
  ...defaults.filter((plugin) => plugin !== Accessibility),
  Accessibility.configure({ announcements: dragAnnouncements, screenReaderInstructions: instructions }),
];

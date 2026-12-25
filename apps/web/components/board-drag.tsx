'use client';

import { Accessibility, PointerActivationConstraints, StyleInjector } from '@dnd-kit/dom';
import { type DragDropProvider, PointerSensor } from '@dnd-kit/react';
import type { ComponentProps } from 'react';
import { columnToSet, dropTarget, isDragData } from '../lib/board/drag';
import type { GroupRef } from '../lib/display/groups';
import { pageNonce } from '../lib/page-nonce';

/** Whether the board refuses to move an issue to a column (`moveRefusal`): the card then stays where it is. */
type Refuses = (issueId: string, column: GroupRef) => boolean;

type Announcements = NonNullable<NonNullable<ConstructorParameters<typeof Accessibility>[1]>['announcements']>;
type Plugins = Exclude<NonNullable<ComponentProps<typeof DragDropProvider>['plugins']>, (...args: never[]) => unknown>;

/**
 * What a screen reader hears while a card is dragged (accessibility.md, Board), through the drag library's polite
 * live region: "Picked up WEB-42", "Over In Review", "Moved WEB-42 to In Review". Moving over a status is debounced by
 * the library, so a fast drag across the columns is not read out step by step.
 */
export const dragAnnouncementsFor = (refuses: Refuses): Announcements => ({
  dragstart({ operation: { source } }) {
    return isDragData(source?.data) ? `Picked up ${source.data.key}.` : undefined;
  },
  dragover({ operation: { source, target } }) {
    if (!isDragData(source?.data)) return undefined;
    const column = dropTarget(target?.data);
    if (column !== null) return `Over ${column.name}.`;
    return source.data.grouping === 'status' ? 'Not over a status.' : 'Not over a column.';
  },
  dragend({ operation: { source, target }, canceled }) {
    const data = source?.data;
    if (!isDragData(data)) return undefined;
    const column = canceled ? null : columnToSet(data, target?.data);
    if (column !== null && !refuses(data.issueId, column)) return `Moved ${data.key} to ${column.name}.`;
    return `${canceled ? 'Move canceled. ' : ''}${data.key} stays in ${data.name}.`;
  },
});

/** Read with each card: what dragging it does, with a pointer or the keyboard (#191, `useKeyboardDrag`). */
const instructions = {
  draggable:
    'Press Space to pick the card up, the left and right arrows to choose a column and Space to drop it. Escape cancels.',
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

/**
 * The library's defaults with our announcements and instructions, and the page's nonce on the styles it adds: they
 * place the lifted card under the pointer, and the Content Security Policy refuses them without it.
 * Make it once per board: a new one rebuilds the plugins.
 */
export const dragPluginsFor =
  (refuses: Refuses) =>
  (defaults: Plugins): Plugins => [
    ...defaults.filter((plugin) => plugin !== Accessibility),
    Accessibility.configure({
      announcements: dragAnnouncementsFor(refuses),
      screenReaderInstructions: instructions,
    }),
    // The manager adds this plugin itself; naming it again only sets its options.
    StyleInjector.configure({ nonce: pageNonce() }),
  ];

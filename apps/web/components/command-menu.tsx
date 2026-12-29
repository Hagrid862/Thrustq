'use client';

import { CommandPalette, type CommandPaletteCommand } from '@lurtia/lurt';
import type { MatchRange } from '@thrustq/shared';
import {
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import type { Command, CommandRunContext, CommandStep } from '../lib/command-menu/commands';
import type { CommandRegistry } from '../lib/command-menu/registry';
import { resolveResults } from '../lib/command-menu/results';
import { cx } from '../lib/cx';
import { isFocusLost } from '../lib/focus';
import { STILL_LOADING_NOTICE } from '../lib/issue/create-issue';
import { useSyncStatus } from '../lib/sync/provider';
import { usePhone } from '../lib/use-phone';
import { Icon } from './icon';
import { ShortcutKeys } from './shortcut-keys';

type Props = {
  registry: CommandRegistry;
  /** Opens inside this step (the `/` search). It is the first level: `Esc` closes there and the chip is not shown. */
  initialStep?: CommandStep;
  /** What had focus when the menu was opened; it gets focus back. */
  origin: RefObject<Element | null>;
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

/** The marks of a search, moved `by` characters, in the palette's form. */
const marks = (ranges: readonly MatchRange[] = [], by = 0) =>
  ranges.map(({ start, end }) => [start + by, end + by] as const);

/**
 * A command as a row of the palette: icon, the title (after its reference, such as an issue's ID), a second line, the
 * shortcut and the chevron of a step. `next` is the palette's name for the step the command would open.
 */
function toRow(command: Command, next: string, run: () => void): CommandPaletteCommand {
  const { reference, title, leading, icon, shortcut, disabledReason } = command;
  return {
    value: command.id,
    label: reference ? `${reference} ${title}` : title,
    // Only what a search matched is marked: an empty list keeps the palette from marking the typed words itself.
    labelMatches: marks(command.titleRanges, reference ? reference.length + 1 : 0),
    description: command.description,
    descriptionMatches: marks(command.descriptionRanges),
    unavailable: disabledReason,
    icon: leading ?? (icon && <Icon as={icon} />),
    shortcut: (shortcut || leading) && (
      <>
        {shortcut && <ShortcutKeys shortcut={shortcut} />}
        {/* The palette hides the icon from screen readers, and a status icon is what names the status. */}
        {leading && <span className="sr-only">{leading}</span>}
      </>
    ),
    step: command.opensStep && !disabledReason ? next : undefined,
    // A command closes the menu itself, when it means to.
    closeOnSelect: false,
    onSelect: run,
  };
}

/**
 * The command menu (F12, `command menu` in components.md, #193): Lurt's `CommandPalette` over the app's commands. It
 * lists what screens registered (`useRegisterCommands`), filtered by the query; a command that returns a step continues
 * in the same menu. The results, their order and the steps are the app's (`lib/command-menu`); the palette draws them.
 *
 * Keyboard and ARIA (accessibility.md, "Menus and command menu"): a modal `dialog` named "Command menu"; the input is
 * a combobox and the list a listbox with `aria-activedescendant`, the groups `role="group"` labelled by their name.
 * `↑` / `↓` move, `Enter` runs, `Esc` goes back a step or closes, `Backspace` on an empty query goes back, the chip
 * (named "<step>, back") too. "No results" is said in a polite live region. Focus is trapped and returns to where it
 * came from; a click on the scrim closes the menu. A bottom sheet with no footer on phones.
 */
export function CommandMenu({ registry, initialStep, origin, open, onOpenChange }: Props) {
  const registered = useSyncExternalStore(registry.subscribe, registry.getSnapshot, registry.getSnapshot);
  // The menu stays mounted when closed. It stops taking the screens' changes then, or each one (`J` moving the focused
  // issue) would run the last search again (#605). The list stays as it was while it fades out.
  const [sources, setSources] = useState(registered);
  if (open && sources !== registered) setSources(registered);
  const [steps, setSteps] = useState<readonly CommandStep[]>(() => (initialStep ? [initialStep] : []));
  const [query, setQuery] = useState('');
  const afterClose = useRef<(() => void)[]>([]);
  const phone = usePhone();
  const popup = useRef<HTMLDivElement | null>(null);
  // Whether the menu is on the page and closed, for what waits for its panel to leave.
  const closed = useRef(false);
  useLayoutEffect(() => {
    closed.current = !open;
    return () => {
      closed.current = false;
    };
  }, [open]);

  const step = steps.at(-1);
  const results = useMemo(() => resolveResults({ sources, step, query }), [sources, step, query]);
  // Before the first pull has arrived there is nothing to search yet, which is not the same as nothing found.
  const sync = useSyncStatus();
  const loading = !sync.hasCopy && sync.state === 'syncing';

  const enter = (next: readonly CommandStep[]) => {
    setSteps(next);
    setQuery('');
  };

  const run = (command: Command) => {
    const menu: CommandRunContext = {
      close: () => onOpenChange(false),
      afterClose: (then) => {
        afterClose.current.push(then);
      },
    };
    const next = command.run(menu);
    if (next) enter([...steps, next]);
  };

  // The palette keeps the highlight at its place when the list becomes another step's. Every step starts at its first
  // row: `Home`, which the palette takes as it takes the person's.
  const shown = useRef(step);
  useEffect(() => {
    if (shown.current === step) return;
    shown.current = step;
    popup.current
      ?.querySelector('[role="combobox"]')
      ?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
  }, [step]);

  // The palette has no callback for "closed": its panel leaves the page once it has faded out. Focus then goes back to
  // where the menu was opened from, or stays on the page when that is gone, and what a command queued runs. A panel that
  // left for another reason (the menu was opened again while it faded out, which mounts a new one) does neither.
  const panel = useCallback(
    (element: HTMLDivElement | null) => {
      popup.current = element;
      if (element) return;
      // Not at once: the rest of the page is inert until the palette has finished leaving.
      setTimeout(() => {
        if (!closed.current) return;
        const queued = afterClose.current;
        afterClose.current = [];
        const from = origin.current;
        if (isFocusLost() && from instanceof HTMLElement && from.isConnected) from.focus({ preventScroll: true });
        for (const then of queued) then();
      });
    },
    [origin],
  );

  // To the palette a step is named by its depth; only the last one is drawn.
  const groups = results.groups.map((group) => ({
    label: group.label,
    commands: group.commands.map((command) => toRow(command, `${steps.length}`, () => run(command))),
  }));

  return (
    <CommandPalette
      ref={panel}
      data-command-menu=""
      // Base UI makes the rest of the page inert but leaves `aria-modal` out; accessibility.md asks for it.
      aria-modal="true"
      label="Command menu"
      open={open}
      onOpenChange={onOpenChange}
      // `⌘K` is the app's shortcut (`CommandMenuProvider`), with its rules about other dialogs.
      hotkey={false}
      // The palette's own return moves focus to another control when the one the menu was opened from is gone (a row
      // left behind by "Go to Inbox"), which takes the keys away from the page. It is this component's instead.
      finalFocus={false}
      sheetOnPhones
      commands={step ? [] : groups}
      steps={steps.map((entry, depth) => ({
        value: `${depth}`,
        label: entry.title,
        placeholder: entry.placeholder,
        commands: entry === step ? groups : [],
      }))}
      path={steps.map((_, depth) => `${depth}`)}
      // Going back comes from the palette (`Esc`, `Backspace`, the chip); going in is `run`'s.
      onPathChange={(path) => {
        if (path.length < steps.length) enter(steps.slice(0, path.length));
      }}
      query={query}
      onQueryChange={setQuery}
      // `resolveResults` already filtered and ordered them.
      filter={null}
      // Nothing typed and nothing to list (a search step before the first letter) is not "no results".
      emptyTitle={(typed) => (loading ? STILL_LOADING_NOTICE : typed ? 'No results' : '')}
      emptyDescription={loading ? null : undefined}
      // A phone has no `Esc`: its button says what it does.
      closeLabel={phone ? 'Close menu' : 'Close'}
      escapeKey={phone ? 'Close' : 'esc'}
      moveHint="Navigate"
      openHint="Select"
      closeHint="Close"
      backHint="Back"
      className={cx(
        // Wider than the library's 440, so that the titles of issues fit on a line. Not on a phone, where it is a sheet.
        'sm:w-160',
        // Phones have no key hints to give.
        'max-md:[&_[data-command-footer]]:hidden',
        results.flat.length === 0 && !results.empty && !loading && '[&_[data-command-message]]:hidden',
      )}
    />
  );
}

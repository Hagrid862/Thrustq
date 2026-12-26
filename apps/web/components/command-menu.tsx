'use client';

import { Dialog } from '@base-ui/react/dialog';
import { IconChevronRight, IconSearch, IconSearchOff, IconX, type Icon as TablerIcon } from '@tabler/icons-react';
import {
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import type { Command, CommandRunContext, CommandStep } from '../lib/command-menu/commands';
import type { CommandRegistry } from '../lib/command-menu/registry';
import { resolveResults } from '../lib/command-menu/results';
import { cx } from '../lib/cx';
import { STILL_LOADING_NOTICE } from '../lib/issue/create-issue';
import { useShortcutHint } from '../lib/shortcuts/hooks';
import { useSyncStatus } from '../lib/sync/provider';
import { useWholeRows } from '../lib/use-whole-rows';
import { EmptyBody } from './empty-state';
import { HighlightedText } from './highlighted-text';
import { Icon } from './icon';
import { IconButton } from './icon-button';
import { Kbd } from './kbd';
import { commandItemClass, levelThree, modalMotion, scrimClass } from './overlay';
import { ShortcutKeys } from './shortcut-keys';

type Props = {
  registry: CommandRegistry;
  /** Opens inside this step (the `/` search). It is the first level: `Esc` closes there and the chip is not shown. */
  initialStep?: CommandStep;
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

/**
 * Phone web (#447): the menu is a bottom sheet, like a picker (components.md, "Mobile navigation"): 8 px from the
 * edges and from the keyboard (`interactiveWidget` in the layout resizes the page), sliding up instead of scaling.
 * It keeps the full height whatever it lists, so the field does not move under the fingers while the person types.
 */
const commandSheet = cx(
  'max-md:inset-x-8 max-md:top-auto max-md:bottom-8 max-md:h-[calc(100dvh-16px)] max-md:max-h-none max-md:w-auto max-md:max-w-none max-md:translate-x-0',
  'max-md:transition-[translate,opacity] max-md:data-ending-style:scale-100 max-md:data-ending-style:translate-y-full max-md:data-starting-style:scale-100 max-md:data-starting-style:translate-y-full',
);

/** The issue the commands of a group act on, when several name one and it is the same. */
function sharedReference(commands: readonly Command[]): string | undefined {
  const references = commands.flatMap((command) => command.reference ?? []);
  return references.length > 1 && new Set(references).size === 1 ? references[0] : undefined;
}

/** One row (`picker/item` at 36 px): icon, title, a quieter line, then the chevron of a step or the shortcut. */
function Item({
  command,
  id,
  active,
  shared,
  onActivate,
  onRun,
}: {
  command: Command;
  id: string;
  active: boolean;
  /** Its group names the reference once, at its head. */
  shared: boolean;
  onActivate: () => void;
  onRun: () => void;
}) {
  const { aria } = useShortcutHint(command.shortcut);
  const shownNote = command.disabledReason ?? command.description;
  return (
    // Options of an `aria-activedescendant` listbox are never focused themselves; focus stays in the input. A click
    // is for the pointer: the keyboard picks with `Enter` in the input.
    // biome-ignore lint/a11y/useKeyWithClickEvents: see above.
    // biome-ignore lint/a11y/useFocusableInteractive: see above.
    <div
      role="option"
      id={id}
      aria-selected={active}
      aria-disabled={command.disabledReason ? true : undefined}
      aria-keyshortcuts={aria}
      data-highlighted={active ? '' : undefined}
      // Keeps focus in the input.
      onMouseDown={(event) => event.preventDefault()}
      onPointerMove={onActivate}
      onClick={onRun}
      data-disabled={command.disabledReason ? '' : undefined}
      className={cx(commandItemClass, shownNote && 'max-md:h-auto max-md:min-h-44 max-md:py-4')}
    >
      {command.leading ? (
        <span className="grid size-16 shrink-0 place-items-center">{command.leading}</span>
      ) : (
        command.icon && (
          <span
            aria-hidden
            className={cx('grid size-16 shrink-0 place-items-center', command.iconClassName ?? 'text-text-secondary')}
          >
            <Icon as={command.icon} />
          </span>
        )
      )}
      {command.reference && (
        // Said by every option, and drawn once when the whole group is about one issue.
        <span className={shared ? 'sr-only' : 'shrink-0 text-small text-text-tertiary tabular-nums'}>
          {command.reference}
        </span>
      )}
      {/* Phones put the quieter line under the title, where it has the row's width. */}
      <span
        className={cx(
          'flex min-w-0 items-baseline gap-8 max-md:flex-col max-md:items-stretch max-md:gap-0',
          shownNote && 'flex-1',
        )}
      >
        <span className={cx('min-w-0 truncate', shownNote && 'md:max-w-[75%] md:shrink-0')}>
          <HighlightedText text={command.title} ranges={command.titleRanges} />
        </span>
        {shownNote && (
          <span className="min-w-0 truncate text-small text-text-tertiary">
            <HighlightedText text={shownNote} ranges={command.disabledReason ? undefined : command.descriptionRanges} />
          </span>
        )}
      </span>
      <span className={cx('flex shrink-0 items-center gap-4', !shownNote && 'ml-auto')}>
        {command.shortcut && (
          // A touch screen has no keys to press.
          <span className="contents max-md:hidden">
            <ShortcutKeys shortcut={command.shortcut} aria-hidden />
          </span>
        )}
        {command.opensStep && !command.disabledReason && (
          <Icon aria-hidden as={IconChevronRight} className="text-text-tertiary" />
        )}
      </span>
    </div>
  );
}

/** The list's place when it has no rows. */
function Nothing({ icon, text, hint }: { icon: TablerIcon; text: string; hint?: string }) {
  return <EmptyBody icon={icon} sentence={text} hint={hint} className="py-24" />;
}

/** The key hints of the footer: decorative, the keys do the same everywhere. */
function Hint({ keycap, children }: { keycap: ReactNode; children: string }) {
  return (
    <span className="flex items-center gap-4">
      {keycap}
      {children}
    </span>
  );
}

/**
 * The command menu (F12, `command menu` in components.md, #193): 640 wide on the scrim, an input row with the step chip,
 * the list in groups and a footer with the keys (a bottom sheet with no footer on phones). Lists what screens registered (`useRegisterCommands`), filtered by
 * the query; a command that returns a step continues in the same menu.
 *
 * Keyboard and ARIA (accessibility.md, "Menus and command menu"): a modal `dialog` named "Command menu"; the input is
 * a combobox and the list a listbox with `aria-activedescendant`, the groups `role="group"` labelled by their name.
 * `↑` / `↓` move, `Enter` runs, `Esc` goes back a step or closes, `Backspace` on an empty query goes back, the chip
 * (named "<step>, back") too. "No results" is plain text in a polite live region. Focus is trapped and returns to where it came
 * from; a click on the scrim closes the menu.
 */
export function CommandMenu({ registry, initialStep, open, onOpenChange }: Props) {
  const baseId = useId();
  const registered = useSyncExternalStore(registry.subscribe, registry.getSnapshot, registry.getSnapshot);
  // The menu stays mounted when closed. It stops taking the screens' changes then, or each one (`J` moving the focused
  // issue) would run the last search again (#605). The list stays as it was while it fades out.
  const [sources, setSources] = useState(registered);
  if (open && sources !== registered) setSources(registered);
  const [steps, setSteps] = useState<readonly CommandStep[]>(() => (initialStep ? [initialStep] : []));
  // Steps below this are the menu's own first level; only the ones the person opened from there can be left.
  const baseDepth = initialStep ? 1 : 0;
  const canGoBack = steps.length > baseDepth;
  const [query, setQuery] = useState('');
  const [activeId, setActiveId] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const list = useWholeRows('[role="option"]');
  const afterClose = useRef<(() => void)[]>([]);

  const step = steps.at(-1);
  const results = useMemo(() => resolveResults({ sources, step, query }), [sources, step, query]);
  // Before the first pull has arrived there is nothing to search yet, which is not the same as nothing found.
  const sync = useSyncStatus();
  const loading = !sync.hasCopy && sync.state === 'syncing';
  // The first row is active until the person moves: after typing, after a step, and when the active row is gone.
  const active = results.flat.find((command) => command.id === activeId) ?? results.flat[0];
  // By the command, not by its place: with an id per place, new results keep the old `aria-activedescendant` and a
  // screen reader says nothing.
  const optionId = (command: Command) => `${baseId}-${command.id.replace(/\s/g, '_')}`;
  const activeOptionId = active ? optionId(active) : undefined;

  useEffect(() => {
    if (activeOptionId) document.getElementById(activeOptionId)?.scrollIntoView?.({ block: 'nearest' });
  }, [activeOptionId]);

  const enter = (next: readonly CommandStep[]) => {
    setSteps(next);
    setQuery('');
    setActiveId(null);
  };
  const back = () => {
    if (!canGoBack) return;
    enter(steps.slice(0, -1));
    // The step chip leaves with the step: `Esc` on it would leave focus on the dialog.
    input.current?.focus();
  };

  const run = (command: Command) => {
    if (command.disabledReason) return;
    const menu: CommandRunContext = {
      close: () => onOpenChange(false),
      afterClose: (then) => {
        afterClose.current.push(then);
      },
    };
    const next = command.run(menu);
    if (next) enter([...steps, next]);
  };

  const move = (by: 1 | -1) => {
    const { flat } = results;
    if (flat.length === 0) return;
    const index = active ? flat.indexOf(active) : -1;
    setActiveId(flat[(index + by + flat.length) % flat.length]?.id ?? null);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      move(event.key === 'ArrowDown' ? 1 : -1);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      if (active) run(active);
    } else if (event.key === 'Backspace' && query === '' && canGoBack) {
      event.preventDefault();
      back();
    }
  };

  const placeholder = step?.placeholder ?? 'Type a command or search…';
  const labelId = (groupId: string) => `${baseId}-group-${groupId}`;

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next, details) => {
        // `Esc` goes back one step first; at the first level it closes.
        if (!next && details.reason === 'escape-key' && canGoBack) {
          details.cancel();
          back();
          return;
        }
        onOpenChange(next);
      }}
      onOpenChangeComplete={(next) => {
        if (next) return;
        const queued = afterClose.current;
        afterClose.current = [];
        for (const then of queued) then();
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className={scrimClass} />
        <Dialog.Popup
          data-command-menu=""
          // Base UI makes the rest of the page inert but leaves `aria-modal` out; accessibility.md asks for it.
          aria-modal="true"
          initialFocus={input}
          className={cx(
            levelThree,
            modalMotion,
            'fixed top-[18%] left-1/2 z-50 flex max-h-[min(480px,70dvh)] w-640 max-w-[calc(100vw-var(--space-16))] -translate-x-1/2 flex-col rounded-12',
            commandSheet,
          )}
        >
          <Dialog.Title className="sr-only">Command menu</Dialog.Title>
          <div className="flex h-command-input shrink-0 items-center gap-12 px-16">
            <Icon as={IconSearch} className="shrink-0 text-text-tertiary" />
            {step && canGoBack && (
              <button
                type="button"
                // The name starts with the visible step title (axe `label-content-name-mismatch`, #477).
                aria-label={`${step.title}, back`}
                onClick={back}
                className="flex h-24 shrink-0 items-center gap-4 rounded-full bg-surface-chip pr-4 pl-8 text-small-medium text-text-secondary outline-none hover:bg-surface-overlay-pressed hover:text-text-primary active:bg-surface-overlay-pressed active:text-text-primary focus-visible:outline-2 focus-visible:outline-accent-focus focus-visible:outline-offset-2 focus-visible:outline-solid"
              >
                {step.title}
                <Icon as={IconX} size={14} />
              </button>
            )}
            <input
              ref={input}
              role="combobox"
              aria-expanded={results.flat.length > 0}
              aria-controls={`${baseId}-list`}
              aria-activedescendant={activeOptionId}
              aria-autocomplete="list"
              aria-label={step ? `${step.title}, ${step.placeholder}` : placeholder}
              placeholder={placeholder}
              value={query}
              autoComplete="off"
              autoCorrect="off"
              spellCheck={false}
              onChange={(event) => {
                setQuery(event.target.value);
                setActiveId(null);
              }}
              onKeyDown={onKeyDown}
              className="h-full min-w-0 flex-1 bg-transparent text-ellipsis text-reading text-text-primary outline-none placeholder:text-text-tertiary"
            />
            <ShortcutKeys shortcut="close" aria-hidden />
            {/* Phones have no `Esc`, and only a strip of scrim to tap. */}
            <IconButton icon={IconX} label="Close" onClick={() => onOpenChange(false)} className="md:hidden" />
          </div>

          <div
            ref={list}
            id={`${baseId}-list`}
            role="listbox"
            aria-label={step?.title ?? 'Commands'}
            // It ends on a whole row (`useWholeRows`): one cut through or faded reads as turned off.
            className="relative min-h-0 flex-1 overflow-y-auto px-8 pt-8 pb-4 max-md:mb-8"
            hidden={results.flat.length === 0}
          >
            {results.groups.map((group) => {
              const reference = sharedReference(group.commands);
              return (
                // A group is a labelled run of options; `fieldset` would be a form control.
                // biome-ignore lint/a11y/useSemanticElements: see above.
                <div key={group.id} role="group" aria-labelledby={labelId(group.id)} className="flex flex-col">
                  <div className="flex h-28 shrink-0 items-center gap-8 px-8 pt-8 pb-4 text-small-medium text-text-tertiary">
                    <span id={labelId(group.id)}>{group.label}</span>
                    {reference && (
                      <span aria-hidden className="rounded-full bg-surface-chip px-8 text-text-secondary tabular-nums">
                        {reference}
                      </span>
                    )}
                  </div>
                  {group.commands.map((command) => (
                    <Item
                      key={command.id}
                      command={command}
                      id={optionId(command)}
                      active={command === active}
                      shared={reference !== undefined}
                      onActivate={() => setActiveId(command.id)}
                      onRun={() => run(command)}
                    />
                  ))}
                </div>
              );
            })}
          </div>
          {/* Polite live region, always mounted so the change is announced (accessibility.md). */}
          <div role="status" aria-live="polite" className={cx(results.empty && 'flex flex-col')}>
            {results.empty && (
              <Nothing
                icon={IconSearchOff}
                text={loading ? STILL_LOADING_NOTICE : 'No results'}
                hint={loading ? undefined : 'Try other words.'}
              />
            )}
            {/* How many there are for what was typed; the list itself shows it to the eye. */}
            {!results.empty && query.trim() !== '' && (
              <span className="sr-only">
                {results.flat.length} {results.flat.length === 1 ? 'result' : 'results'}
              </span>
            )}
          </div>

          {/* A search step that has nothing to list yet says what it searches. */}
          {step?.search && results.flat.length === 0 && !results.empty && (
            <Nothing icon={IconSearch} text="Find an issue" hint="By its ID or by words of its title or text." />
          )}

          <div
            aria-hidden
            className="flex h-35 shrink-0 items-center gap-16 border-t border-border-default px-16 text-small text-text-tertiary max-md:hidden"
          >
            {results.flat.length > 0 && (
              <>
                <Hint keycap={<Kbd>{'↑↓'}</Kbd>}>Navigate</Hint>
                <Hint keycap={<Kbd>{'Enter'}</Kbd>}>Select</Hint>
              </>
            )}
            <Hint keycap={<ShortcutKeys shortcut="close" />}>{canGoBack ? 'Back' : 'Close'}</Hint>
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

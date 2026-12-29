'use client';

import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { CommandSource, CommandStep } from '../lib/command-menu/commands';
import { CommandRegistry } from '../lib/command-menu/registry';
import { useShortcut } from '../lib/shortcuts/hooks';
import { CommandMenu } from './command-menu';

/** `step` opens the menu inside that step, with nothing to go back to: `Esc` closes it (the `/` search). */
type OpenOptions = { step?: CommandStep };

type CommandMenuControls = {
  open: (options?: OpenOptions) => void;
  close: () => void;
  registry: CommandRegistry;
  /**
   * The "Search issues" step, once `IssueJumpCommands` has made it (`null` before, and without a copy to search). A ref,
   * not state: it changes whenever the search's inputs do, and nothing needs to redraw for it.
   */
  searchStep: { current: CommandStep | null };
};

const CommandMenuContext = createContext<CommandMenuControls | null>(null);

/** Opens and closes the command menu from code (a button, a command). Needs a `CommandMenuProvider` around it. */
export function useCommandMenu(): Pick<CommandMenuControls, 'open' | 'close'> {
  const controls = useContext(CommandMenuContext);
  if (!controls) throw new Error('useCommandMenu needs a CommandMenuProvider');
  return controls;
}

/**
 * Opens the menu at its first level, for a button (phone web's search button in the header, #447). `null` without a
 * provider around it.
 */
export function useOpenCommandMenu(): (() => void) | null {
  const open = useContext(CommandMenuContext)?.open;
  return useMemo(() => (open ? () => open() : null), [open]);
}

/**
 * Opens the menu inside the "Search issues" step, as `/` does: for a button that has no keyboard to press `/` (the
 * sidebar's "Search issues…" row, on phones too). `null` until the search is ready, and without a provider around it.
 */
export function useOpenIssueSearch(): (() => void) | null {
  const controls = useContext(CommandMenuContext);
  const searchStep = controls?.searchStep;
  const open = controls?.open;
  return useMemo(
    () =>
      searchStep && open
        ? () => {
            if (searchStep.current) open({ step: searchStep.current });
          }
        : null,
    [searchStep, open],
  );
}

/**
 * Opens the menu inside a given step, as `/` does for the search: for a menu item or a button that continues in the
 * command menu (the issue menu's "Mark as blocked by…"). `null` without a provider around it.
 */
export function useOpenCommandStep(): ((step: CommandStep) => void) | null {
  const open = useContext(CommandMenuContext)?.open;
  return useMemo(() => (open ? (step: CommandStep) => open({ step }) : null), [open]);
}

/** Makes `step` the one `useOpenIssueSearch` opens, while the calling component is mounted. */
export function useProvideIssueSearch(step: CommandStep | null) {
  const searchStep = useContext(CommandMenuContext)?.searchStep;
  useEffect(() => {
    if (!searchStep || !step) return;
    searchStep.current = step;
    return () => {
      if (searchStep.current === step) searchStep.current = null;
    };
  }, [searchStep, step]);
}

/**
 * Lists commands in the command menu while the calling component is mounted (and `source` isn't `null`): the one way
 * a screen adds to it. Make `source` with `useMemo`: a new object registers anew. Without a provider around it, it
 * does nothing, so a component that registers renders fine in a test of its own.
 *
 * ```ts
 * const source = useMemo(() => ({ id: 'issue-actions', commands: [...] }), [...]);
 * useRegisterCommands(source);
 * ```
 */
export function useRegisterCommands(source: CommandSource | null) {
  const registry = useContext(CommandMenuContext)?.registry;
  useEffect(() => {
    if (!registry || !source) return;
    return registry.register(source);
  }, [registry, source]);
}

/**
 * Keeps what has focus as the place to give it back to. Focus inside a menu (open, or fading out when it is opened
 * again) is not such a place: the one noted before stays.
 */
function noteOrigin(origin: { current: Element | null }) {
  const active = document.activeElement;
  if (!active?.closest('[data-command-menu]')) origin.current = active;
}

/**
 * The command menu of the workspace (F12, #193): `⌘K` opens it from anywhere, also while typing, and closes it again.
 * It shows what screens registered with `useRegisterCommands`. The menu is mounted anew for every opening, so it starts
 * at the first level with an empty query.
 */
export function CommandMenuProvider({ children }: { children: ReactNode }) {
  const registry = useMemo(() => new CommandRegistry(), []);
  const searchStep = useRef<CommandStep | null>(null);
  const [session, setSession] = useState<{ id: number; open: boolean; step?: CommandStep }>({ id: 0, open: false });

  const origin = useRef<Element | null>(null);

  const open = useCallback((options?: OpenOptions) => {
    noteOrigin(origin);
    setSession((current) => (current.open ? current : { id: current.id + 1, open: true, step: options?.step }));
  }, []);
  const close = useCallback(() => setSession((current) => ({ ...current, open: false })), []);

  // `⌘K` again closes the menu: it is the one shortcut that works over the menu itself.
  useShortcut(
    'command-menu',
    () => {
      noteOrigin(origin);
      setSession((current) => (current.open ? { ...current, open: false } : { id: current.id + 1, open: true }));
    },
    {
      inOverlay: (overlay) => overlay.hasAttribute('data-command-menu'),
    },
  );

  const controls = useMemo(() => ({ open, close, registry, searchStep }), [open, close, registry]);

  return (
    <CommandMenuContext.Provider value={controls}>
      {children}
      {session.id > 0 && (
        <CommandMenu
          key={session.id}
          registry={registry}
          initialStep={session.step}
          origin={origin}
          open={session.open}
          onOpenChange={(next) => (next ? open() : close())}
        />
      )}
    </CommandMenuContext.Provider>
  );
}

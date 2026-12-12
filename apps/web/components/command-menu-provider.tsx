'use client';

import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { CommandSource, CommandStep } from '../lib/command-menu/commands';
import { CommandRegistry } from '../lib/command-menu/registry';
import { useShortcut } from '../lib/shortcuts/hooks';
import { CommandMenu } from './command-menu';

/** `step` opens the menu inside that step, with nothing to go back to: `Esc` closes it (the `/` search). */
type OpenOptions = { step?: CommandStep };

type CommandMenuControls = { open: (options?: OpenOptions) => void; close: () => void; registry: CommandRegistry };

const CommandMenuContext = createContext<CommandMenuControls | null>(null);

/** Opens and closes the command menu from code (a button, a command). Needs a `CommandMenuProvider` around it. */
export function useCommandMenu(): Pick<CommandMenuControls, 'open' | 'close'> {
  const controls = useContext(CommandMenuContext);
  if (!controls) throw new Error('useCommandMenu needs a CommandMenuProvider');
  return controls;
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
 * The command menu of the workspace (F12, #193): `⌘K` opens it from anywhere, also while typing, and closes it again.
 * It shows what screens registered with `useRegisterCommands`. The menu is mounted anew for every opening, so it starts
 * at the first level with an empty query.
 */
export function CommandMenuProvider({ children }: { children: ReactNode }) {
  const registry = useMemo(() => new CommandRegistry(), []);
  const [session, setSession] = useState<{ id: number; open: boolean; step?: CommandStep }>({ id: 0, open: false });

  const open = useCallback(
    (options?: OpenOptions) =>
      setSession((current) => (current.open ? current : { id: current.id + 1, open: true, step: options?.step })),
    [],
  );
  const close = useCallback(() => setSession((current) => ({ ...current, open: false })), []);

  // `⌘K` again closes the menu: it is the one shortcut that works over the menu itself.
  useShortcut(
    'command-menu',
    () => setSession((current) => (current.open ? { ...current, open: false } : { id: current.id + 1, open: true })),
    {
      inOverlay: (overlay) => overlay.hasAttribute('data-command-menu'),
    },
  );

  const controls = useMemo(() => ({ open, close, registry }), [open, close, registry]);

  return (
    <CommandMenuContext.Provider value={controls}>
      {children}
      {session.id > 0 && (
        <CommandMenu
          key={session.id}
          registry={registry}
          initialStep={session.step}
          open={session.open}
          onOpenChange={(next) => (next ? open() : close())}
        />
      )}
    </CommandMenuContext.Provider>
  );
}

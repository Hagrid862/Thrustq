'use client';

import type { CommandRunContext, CommandSource } from '../lib/command-menu/commands';
import type { ShortcutId } from '../lib/shortcuts/definitions';
import { useShortcut } from '../lib/shortcuts/hooks';
import { useOpenCommandStep } from './command-menu-provider';

/** A command that opens a step only answers it: it has no menu to close yet. */
const NO_MENU: CommandRunContext = { close: () => {}, afterClose: (then) => then() };

/**
 * A key that opens the command menu inside the step of a command of `source`, as picking it there would. It declines
 * while the command isn't listed, so the key is left to whoever else wants it.
 */
export function useStepShortcut(shortcut: ShortcutId, source: CommandSource | null, commandId: string) {
  const openStep = useOpenCommandStep();
  const command = source?.commands.find((entry) => entry.id === commandId);
  useShortcut(
    shortcut,
    () => {
      const step = command?.run(NO_MENU);
      if (step) openStep?.(step);
    },
    { enabled: command !== undefined && !command.disabledReason && openStep !== null },
  );
}

/**
 * The commands screens have registered (#193). A plain store: `register` adds a source until the returned function is
 * called, and `subscribe` / `getSnapshot` fit `useSyncExternalStore`, so the open menu follows a source that changes.
 * No React here; `useRegisterCommands` (`components/command-menu-provider.tsx`) is the hook.
 */
import type { CommandSource } from './commands';

export class CommandRegistry {
  private sources: readonly CommandSource[] = [];
  private readonly listeners = new Set<() => void>();

  /**
   * Adds a source until the returned function is called. A source whose id is registered already is a bug (two screens
   * would list one command twice): it throws in development and tests, and in production logs and keeps the first,
   * because callers register in effects, where a throw would replace the page with the error boundary.
   */
  register = (source: CommandSource): (() => void) => {
    if (this.sources.some((other) => other.id === source.id)) {
      const message = `Command source "${source.id}" is already registered.`;
      if (process.env.NODE_ENV !== 'production') throw new Error(message);
      console.error(message);
      return () => {};
    }
    this.sources = [...this.sources, source];
    this.notify();
    return () => {
      if (!this.sources.includes(source)) return;
      this.sources = this.sources.filter((other) => other !== source);
      this.notify();
    };
  };

  /** The registered sources in registration order. The same array until one is added or removed. */
  getSnapshot = (): readonly CommandSource[] => this.sources;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  private notify() {
    for (const listener of this.listeners) listener();
  }
}

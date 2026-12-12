import { afterEach, describe, expect, it, vi } from 'vitest';
import { CommandRegistry } from './registry';

const source = (id: string) => ({ id, commands: [] });

describe('CommandRegistry', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('lists sources in registration order and drops one when its function is called', () => {
    const registry = new CommandRegistry();
    const a = source('a');
    const undoA = registry.register(a);
    registry.register(source('b'));
    expect(registry.getSnapshot().map((entry) => entry.id)).toEqual(['a', 'b']);
    undoA();
    undoA();
    expect(registry.getSnapshot().map((entry) => entry.id)).toEqual(['b']);
  });

  it('tells listeners, and hands out the same array until something changes', () => {
    const registry = new CommandRegistry();
    const listener = vi.fn();
    const stop = registry.subscribe(listener);
    const before = registry.getSnapshot();
    expect(registry.getSnapshot()).toBe(before);
    const undo = registry.register(source('a'));
    undo();
    expect(listener).toHaveBeenCalledTimes(2);
    expect(registry.getSnapshot()).not.toBe(before);
    stop();
    registry.register(source('b'));
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it('refuses a second source with the same id: a throw in development, the first kept in production', () => {
    const registry = new CommandRegistry();
    registry.register(source('a'));
    expect(() => registry.register(source('a'))).toThrow('already registered');

    vi.stubEnv('NODE_ENV', 'production');
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const undo = registry.register(source('a'));
    expect(error).toHaveBeenCalled();
    undo();
    expect(registry.getSnapshot()).toHaveLength(1);
    error.mockRestore();
  });
});

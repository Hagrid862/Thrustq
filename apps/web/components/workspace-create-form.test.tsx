// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { type CreateWorkspaceOutcome, createWorkspace } from '../lib/workspace/create-workspace';
import { WorkspaceCreateForm } from './workspace-create-form';

function open(create: typeof createWorkspace = createWorkspace) {
  const props = { onCreated: vi.fn(), onOpenWorkspace: vi.fn(), onInviteOnly: vi.fn(), create: vi.fn(create) };
  render(<WorkspaceCreateForm {...props} />);
  return { ...props, user: userEvent.setup() };
}

const answers = (outcome: CreateWorkspaceOutcome) => async () => outcome;
const field = () => screen.getByRole('textbox', { name: 'Workspace name' }) as HTMLInputElement;
const button = (name = 'Create workspace') => screen.getByRole('button', { name });
const described = () =>
  document.getElementById(field().getAttribute('aria-describedby') ?? '')?.textContent ?? undefined;

describe('WorkspaceCreateForm', () => {
  afterEach(cleanup);

  it('has one field, focused, and one button', () => {
    open();
    expect(screen.getAllByRole('textbox')).toHaveLength(1);
    expect(document.activeElement).toBe(field());
    expect(screen.getAllByRole('button')).toHaveLength(1);
  });

  it('shows the address and issue IDs the name leads to, which can not be changed', async () => {
    const { user } = open();
    expect(described()).toMatch(/can't be changed later/);
    await user.type(field(), 'Acme Inc');
    expect(described()).toBe('Address like /acme-inc, issue IDs like ACM-1. Neither can be changed later.');
  });

  it('submits on Enter and hands on where to go', async () => {
    const { user, create, onCreated } = open(answers({ kind: 'created', to: '/acme/project/ACM?first-run' }));
    await user.type(field(), 'Acme{Enter}');
    expect(create).toHaveBeenCalledExactlyOnceWith('Acme');
    expect(onCreated).toHaveBeenCalledExactlyOnceWith('/acme/project/ACM?first-run');
    // Stays pending while the next page loads.
    expect(button('Creating…').getAttribute('aria-disabled')).toBe('true');
  });

  it('does not submit twice while pending', async () => {
    const { user, create } = open(() => new Promise(() => {}));
    await user.type(field(), 'Acme{Enter}{Enter}');
    await user.click(button('Creating…'));
    expect(create).toHaveBeenCalledOnce();
    expect(field().readOnly).toBe(true);
    expect(field().closest('form')?.getAttribute('aria-busy')).toBe('true');
  });

  it('puts a missing name under the field, ties it to it and focuses it', async () => {
    const { user, onCreated } = open();
    await user.click(button());
    expect(field().getAttribute('aria-invalid')).toBe('true');
    expect(described()).toBe('Enter a name for your workspace.');
    expect(document.activeElement).toBe(field());
    expect(onCreated).not.toHaveBeenCalled();

    // Typing again clears the error.
    await user.type(field(), 'A');
    expect(field().getAttribute('aria-invalid')).toBeNull();
  });

  it.each([
    [{ kind: 'offline' }, "Can't reach Thrustq. Check your connection and try again."],
    [{ kind: 'failed' }, 'Something went wrong. Try again.'],
    [{ kind: 'rate-limited', retryAfterSeconds: 60 }, 'Too many tries. Try again in 1 minute.'],
  ] as const)('announces %j, keeps the name and allows another try', async (outcome, message) => {
    const { user, create } = open(answers(outcome));
    await user.type(field(), 'Acme{Enter}');
    expect(screen.getByRole('alert').textContent).toBe(message);
    expect(field().value).toBe('Acme');
    await user.click(button());
    expect(create).toHaveBeenCalledTimes(2);
  });

  it('says someone is already in a workspace and takes them there', async () => {
    const { user, create, onOpenWorkspace } = open(answers({ kind: 'in-workspace' }));
    await user.type(field(), 'Acme{Enter}');
    expect(screen.getByRole('alert').textContent).toBe("You're already in a workspace.");
    await user.click(button('Go to My issues'));
    expect(onOpenWorkspace).toHaveBeenCalledOnce();
    expect(create).toHaveBeenCalledOnce();
  });

  it('hands a refused person to the invite-only state', async () => {
    const { user, onInviteOnly } = open(answers({ kind: 'invite-only' }));
    await user.type(field(), 'Acme{Enter}');
    expect(onInviteOnly).toHaveBeenCalledOnce();
  });
});

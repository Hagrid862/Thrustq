'use client';

import { IconCheck, IconCopy } from '@tabler/icons-react';
import type { ApiToken, ApiTokenScope } from '@thrustq/shared';
import { type FormEvent, useEffect, useId, useRef, useState } from 'react';
import {
  createToken,
  EXPIRY_CHOICES,
  type ExpiryValue,
  expiryText,
  isExpired,
  lastUsedText,
  listTokens,
  revokeToken,
  SCOPE_CHOICES,
  scopeLabel,
  troubleText,
} from '../lib/api-token/tokens';
import { copyText } from '../lib/invitation/invite';
import { toast } from '../lib/toast';
import { Button } from './button';
import { ConfirmDialog } from './confirm-dialog';
import { Field } from './field';
import { SegmentedControl } from './segmented-control';
import { ShellContent } from './shell-content';
import { ShellHeader } from './shell-header';
import { TextInput } from './text-input';

type State = { status: 'loading' } | { status: 'failed' } | { status: 'ready'; tokens: ApiToken[] };

/** A token just made: its secret is here and nowhere else, until the person says they have it. */
type Fresh = { token: ApiToken; secret: string };

const TITLE = 'API tokens';

/**
 * The "API tokens" page (#404, not prototyped in Figma: built from `docs/design`): the person's own personal access
 * tokens, for an agent, a script or the MCP server. Not the workspace's and not owners-only, so any member sees it;
 * a token never has more access than its owner. Create a token with a name, an access level (Read, or Read and write)
 * and an expiry (7 days to 1 year, never "never"); the secret is shown once, with Copy, and gone when the person says
 * "I have copied it". The list shows each token's access, last use and expiry; Revoke asks first and works at once. Tokens
 * are plain endpoints, so everything here needs a connection.
 */
export function ApiTokensPage() {
  const [state, setState] = useState<State>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [fresh, setFresh] = useState<Fresh | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    // `attempt` re-runs it after "Try again".
    void attempt;
    listTokens(controller.signal).then((answer) => {
      if (controller.signal.aborted) return;
      setState((current) =>
        answer.ok
          ? { status: 'ready', tokens: answer.value }
          : current.status === 'ready'
            ? current
            : { status: 'failed' },
      );
    });
    return () => controller.abort();
  }, [attempt]);

  const added = (made: Fresh) => {
    setFresh(made);
    setState((current) => ({
      status: 'ready',
      tokens: [made.token, ...(current.status === 'ready' ? current.tokens : [])],
    }));
  };
  const removed = (id: string) =>
    setState((current) =>
      current.status === 'ready'
        ? { status: 'ready', tokens: current.tokens.filter((token) => token.id !== id) }
        : current,
    );

  return (
    <>
      <ShellHeader title={TITLE} />
      <ShellContent>
        <div className="flex max-w-760 flex-col gap-24 p-24 pt-16">
          <p className="m-0 max-w-560 text-reading text-text-secondary">
            A token lets an agent or a script use Thrustq as you. It can read and change only what you can, and it can’t
            make or revoke tokens. Treat it like a password: anyone who has it can act as you until it expires or you
            revoke it.
          </p>
          {fresh && <NewToken fresh={fresh} onDone={() => setFresh(null)} />}
          <CreateForm locked={fresh !== null} onCreated={added} />
          <TokenList state={state} onRetry={() => setAttempt((count) => count + 1)} onRevoked={removed} />
        </div>
      </ShellContent>
    </>
  );
}

function CreateForm({ locked, onCreated }: { locked: boolean; onCreated: (made: Fresh) => void }) {
  const headingId = useId();
  const [name, setName] = useState('');
  const [scope, setScope] = useState<ApiTokenScope>('read');
  const [expiry, setExpiry] = useState<ExpiryValue>('30');
  const [error, setError] = useState<string | undefined>();
  const [note, setNote] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const nameField = useRef<HTMLInputElement>(null);
  const running = useRef(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    // A second token would replace the secret on the screen before it was copied.
    if (running.current || locked) return;
    const trimmed = name.trim();
    if (!trimmed) {
      setError('Give the token a name, so you can tell it apart later.');
      nameField.current?.focus();
      return;
    }
    running.current = true;
    setBusy(true);
    setError(undefined);
    setNote(undefined);
    const days = EXPIRY_CHOICES.find((choice) => choice.value === expiry)?.days ?? 30;
    const answer = await createToken({ name: trimmed, scope, expiresInDays: days });
    running.current = false;
    setBusy(false);
    if (!answer.ok) {
      setNote(troubleText(answer.trouble, 'make the token'));
      return;
    }
    setName('');
    onCreated({ token: answer.value.token, secret: answer.value.secret });
  };

  const hint = SCOPE_CHOICES.find((choice) => choice.value === scope)?.hint;
  return (
    <section aria-labelledby={headingId} className="flex w-480 max-w-full flex-col gap-12">
      <h2 id={headingId} className="m-0 text-body-medium text-text-primary">
        New token
      </h2>
      <form
        noValidate
        onSubmit={(event) => void submit(event)}
        aria-busy={busy || undefined}
        className="flex flex-col gap-16"
      >
        <Field label="Name" error={error} hint="What it is for, for example “Claude on my laptop”.">
          <TextInput
            ref={nameField}
            value={name}
            maxLength={80}
            autoComplete="off"
            onChange={(event) => {
              setName(event.target.value);
              setError(undefined);
            }}
          />
        </Field>
        <div className="flex flex-col gap-6">
          <span className="text-small-medium text-text-secondary">Access</span>
          <SegmentedControl
            label="Access"
            options={SCOPE_CHOICES.map(({ value, label }) => ({ value, label }))}
            value={scope}
            onValueChange={setScope}
            className="self-start"
          />
          <p className="m-0 text-small text-text-tertiary">{hint}</p>
        </div>
        <div className="flex flex-col gap-6">
          <span className="text-small-medium text-text-secondary">Expires after</span>
          <SegmentedControl
            label="Expires after"
            options={EXPIRY_CHOICES.map(({ value, label }) => ({ value, label }))}
            value={expiry}
            onValueChange={setExpiry}
            className="self-start"
          />
        </div>
        <div className="flex items-center gap-12">
          <Button type="submit" aria-disabled={busy || locked} aria-busy={busy || undefined}>
            Create token
          </Button>
          {locked && !note && (
            <p className="m-0 text-small text-text-tertiary">Press “I have copied it” before you make another token.</p>
          )}
          {note && (
            <p role="status" className="m-0 text-small text-danger-text">
              {note}
            </p>
          )}
        </div>
      </form>
    </section>
  );
}

/**
 * The secret, once. It stays on the screen until "I have copied it", so a missed click on Copy costs nothing. A browser
 * that refuses the clipboard leaves the field selected to copy by hand.
 */
function NewToken({ fresh, onDone }: { fresh: Fresh; onDone: () => void }) {
  const headingId = useId();
  const field = useRef<HTMLInputElement>(null);
  const [copied, setCopied] = useState(false);
  const [refused, setRefused] = useState(false);

  useEffect(() => {
    field.current?.focus();
    field.current?.select();
  }, []);

  const copy = async () => {
    const ok = await copyText(fresh.secret);
    setCopied(ok);
    setRefused(!ok);
    if (ok) toast('Token copied');
    else field.current?.select();
  };

  return (
    <section
      aria-labelledby={headingId}
      className="flex w-480 max-w-full flex-col gap-12 rounded-8 border border-border-strong bg-surface-raised p-16"
    >
      <h2 id={headingId} className="m-0 text-body-medium text-text-primary">
        Copy “{fresh.token.name}” now
      </h2>
      <p className="m-0 text-small text-text-secondary">
        This is the only time the token is shown. Thrustq keeps no copy, so a lost token needs a new one.
      </p>
      <div className="flex items-center gap-8">
        <input
          ref={field}
          readOnly
          aria-label="Token"
          value={fresh.secret}
          spellCheck={false}
          autoComplete="off"
          onFocus={(event) => event.currentTarget.select()}
          className="h-input min-w-0 flex-1 rounded-6 border border-border-input bg-surface-raised px-8 font-mono text-small text-text-primary"
        />
        <Button type="button" variant="secondary" icon={copied ? IconCheck : IconCopy} onClick={() => void copy()}>
          {copied ? 'Copied' : 'Copy'}
        </Button>
      </div>
      {refused && (
        <p role="status" className="m-0 text-small text-text-secondary">
          Your browser blocked copying. Copy the token above by hand.
        </p>
      )}
      <div>
        <Button type="button" onClick={onDone}>
          I have copied it
        </Button>
      </div>
    </section>
  );
}

function TokenList({
  state,
  onRetry,
  onRevoked,
}: {
  state: State;
  onRetry: () => void;
  onRevoked: (id: string) => void;
}) {
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} className="flex max-w-760 flex-col">
      <h2 id={headingId} className="m-0 px-12 pb-4 text-small-medium text-text-tertiary">
        Your tokens
      </h2>
      {state.status === 'loading' ? (
        <p className="m-0 px-12 py-8 text-small text-text-tertiary">Loading…</p>
      ) : state.status === 'failed' ? (
        <p className="m-0 px-12 py-8 text-small text-text-secondary">
          Couldn’t load your tokens.{' '}
          <Button variant="text" size="small" onClick={onRetry}>
            Try again
          </Button>
        </p>
      ) : state.tokens.length === 0 ? (
        <p className="m-0 px-12 py-8 text-small text-text-tertiary">You have no tokens yet.</p>
      ) : (
        <ul aria-label="Your tokens" className="m-0 flex list-none flex-col p-0">
          {state.tokens.map((token) => (
            <TokenRow key={token.id} token={token} onRevoked={() => onRevoked(token.id)} />
          ))}
        </ul>
      )}
    </section>
  );
}

function TokenRow({ token, onRevoked }: { token: ApiToken; onRevoked: () => void }) {
  const expired = isExpired(token);
  const details = [scopeLabel(token.scope), lastUsedText(token.lastUsedAt), expiryText(token.expiresAt)];

  const revoke = async () => {
    const answer = await revokeToken(token.id);
    if (!answer.ok) {
      toast(troubleText(answer.trouble, `revoke ${token.name}`));
      throw new Error('revoke failed');
    }
    toast(`Revoked ${token.name}`);
    onRevoked();
  };

  return (
    <li className="flex min-h-44 items-center gap-12 rounded-6 py-6 pr-8 pl-12 hover:bg-surface-hover">
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="min-w-0 truncate text-body text-text-primary">{token.name}</span>
        <span className={expired ? 'text-small text-danger-text' : 'text-small text-text-tertiary'}>
          {details.filter(Boolean).join(' · ')}
        </span>
      </div>
      <ConfirmDialog
        tone="danger"
        title={`Revoke ${token.name}?`}
        confirmLabel={`Revoke ${token.name}`}
        onConfirm={revoke}
        trigger={
          <Button variant="danger-text" size="small" aria-label={`Revoke ${token.name}`}>
            Revoke
          </Button>
        }
      >
        Anything that uses this token stops working at once. This can’t be undone.
      </ConfirmDialog>
    </li>
  );
}

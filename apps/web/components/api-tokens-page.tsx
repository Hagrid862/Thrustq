'use client';

import { Dialog } from '@base-ui/react/dialog';
import { IconCheck, IconCopy, IconPlus } from '@tabler/icons-react';
import type { ApiToken, ApiTokenScope } from '@thrustq/shared';
import { type FormEvent, type RefObject, useEffect, useRef, useState } from 'react';
import {
  createToken,
  dateText,
  EXPIRY_CHOICES,
  type ExpiryValue,
  expiresText,
  isExpired,
  lastUsedText,
  listTokens,
  revokeToken,
  SCOPE_CHOICES,
  scopeLabel,
  troubleText,
} from '../lib/api-token/tokens';
import { cx } from '../lib/cx';
import { copyText } from '../lib/invitation/invite';
import { useListMotion } from '../lib/list/use-list-motion';
import { toast } from '../lib/toast';
import { useFocusAfterRemoval } from '../lib/use-focus-after-removal';
import { useKeptDialog } from '../lib/use-kept-dialog';
import { usePhone } from '../lib/use-phone';
import { Fold } from './appear';
import { Button } from './button';
import { ConfirmDialog } from './confirm-dialog';
import { Field } from './field';
import { formDialog, scrimClass } from './overlay';
import { SegmentedControl } from './segmented-control';
import { SettingsPageColumn } from './settings-page';
import { arrival, SettingsSection } from './settings-section';
import { ShellContent } from './shell-content';
import { ShellHeader } from './shell-header';
import { TextInput } from './text-input';

type State = { status: 'loading' } | { status: 'failed' } | { status: 'ready'; tokens: ApiToken[] };

const TITLE = 'API tokens';

/** The dialog can't be closed while a token is being made. With no answer after this long it can, and the request stays out. */
const CREATE_TIMEOUT_MS = 30_000;

/** The guide, for the empty state: the file in the repository, which is where the docs live. */
const GUIDE_URL = 'https://github.com/Hagrid862/Thrustq/blob/dev/docs/guides/api-tokens.md';

/**
 * The "API tokens" page (#404, no Figma frame: built from `docs/design` with the parts of the members page): the
 * person's own personal access tokens, for a script or an AI agent. Not the workspace's and not owners-only, so any
 * member sees it. A token acts as its owner in one workspace, the one it was made in (#716), and never has more access
 * than they do. The list shows the tokens of all their workspaces.
 *
 * "Create token" opens a dialog: name, access (Read only, or Read and write) and expiry (7 to 365 days, 30 chosen). The
 * dialog then shows the secret once, with Copy, and only "Done" closes that step: `Esc` and the scrim do nothing, so
 * a stray key can't lose it. The secret lives in the dialog's state and nowhere else (not the list, not storage, not
 * the address) and is gone when it closes. The list shows each token's access, creation, last use and expiry, with
 * Revoke behind a confirmation; revoking waits for the server. Tokens are plain endpoints, so all of it needs a
 * connection.
 */
export function ApiTokensPage() {
  const [state, setState] = useState<State>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [creating, setCreating] = useState(false);
  const opener = useRef<HTMLElement | null>(null);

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

  // A token whose answer came late can be in the list already, from the read after the wait.
  const added = (token: ApiToken) =>
    setState((current) => ({
      status: 'ready',
      tokens: [token, ...(current.status === 'ready' ? current.tokens.filter((other) => other.id !== token.id) : [])],
    }));
  const removed = (id: string) =>
    setState((current) =>
      current.status === 'ready'
        ? { status: 'ready', tokens: current.tokens.filter((token) => token.id !== id) }
        : current,
    );
  const open = (event?: { currentTarget: HTMLElement }) => {
    opener.current = event?.currentTarget ?? null;
    setCreating(true);
  };

  return (
    <>
      <ShellHeader
        title={TITLE}
        actions={
          <Button type="button" variant="primary" size="small" icon={IconPlus} onClick={open}>
            Create token
          </Button>
        }
      />
      <ShellContent>
        <SettingsPageColumn>
          <SettingsSection
            title="Your tokens"
            headingId="api-tokens-heading"
            description="A token acts as you, in the workspace you make it in. Treat tokens like passwords."
          >
            <TokenList
              state={state}
              onRetry={() => setAttempt((count) => count + 1)}
              onRevoked={removed}
              onCreate={open}
            />
          </SettingsSection>
        </SettingsPageColumn>
      </ShellContent>
      <CreateTokenDialog
        open={creating}
        onOpenChange={setCreating}
        onCreated={added}
        onUnknown={() => setAttempt((count) => count + 1)}
        returnFocus={opener}
      />
    </>
  );
}

type DialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: (token: ApiToken) => void;
  /** A create that got no answer: the list may be out of date. */
  onUnknown: () => void;
  returnFocus: RefObject<HTMLElement | null>;
};

/**
 * `Esc` and the scrim are ignored from the moment the token is being made until "Done": closing while it saves would
 * leave a token whose secret nobody saw. A request with no answer unlocks it after `CREATE_TIMEOUT_MS`.
 */
function CreateTokenDialog({ open, onOpenChange, onCreated, onUnknown, returnFocus }: DialogProps) {
  const locked = useRef(false);
  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next, details) => {
        if (!next && locked.current) {
          details.cancel();
          return;
        }
        onOpenChange(next);
      }}
      disablePointerDismissal
    >
      <Dialog.Portal>
        <Dialog.Backdrop className={scrimClass} />
        <Dialog.Popup
          // Base UI makes the rest of the page inert but leaves `aria-modal` out; accessibility.md asks for it.
          aria-modal="true"
          finalFocus={returnFocus}
          className={formDialog}
        >
          <CreateTokenSteps
            locked={locked}
            onClose={() => onOpenChange(false)}
            onCreated={onCreated}
            onUnknown={onUnknown}
          />
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

type Fresh = { token: ApiToken; secret: string };

function CreateTokenSteps({
  locked,
  onClose,
  onCreated,
  onUnknown,
}: {
  locked: RefObject<boolean>;
  onClose: () => void;
  onCreated: (token: ApiToken) => void;
  onUnknown: () => void;
}) {
  // The only place the secret is kept. Unmounting the dialog drops it.
  const [fresh, setFresh] = useState<Fresh | null>(null);
  useEffect(() => {
    locked.current = fresh !== null;
    return () => {
      locked.current = false;
    };
  }, [fresh, locked]);
  if (fresh) return <Reveal fresh={fresh} onDone={onClose} />;
  return (
    <CreateForm
      locked={locked}
      onCancel={onClose}
      onUnknown={onUnknown}
      onLate={onCreated}
      onCreated={(made) => {
        onCreated(made.token);
        setFresh(made);
      }}
    />
  );
}

function CreateForm({
  locked,
  onCancel,
  onCreated,
  onUnknown,
  onLate,
}: {
  locked: RefObject<boolean>;
  onCancel: () => void;
  onUnknown: () => void;
  /** The token was made after the dialog was closed: there is nowhere left to show its secret. */
  onLate: (token: ApiToken) => void;
  onCreated: (made: Fresh) => void;
}) {
  const [name, setName] = useState('');
  const [scope, setScope] = useState<ApiTokenScope>('read');
  const [expiry, setExpiry] = useState<ExpiryValue>('30');
  const [error, setError] = useState<string | undefined>();
  const [note, setNote] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  /** No answer after `CREATE_TIMEOUT_MS`: the dialog can be closed. */
  const [stalled, setStalled] = useState(false);
  const nameField = useRef<HTMLInputElement>(null);
  const running = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (running.current) return;
    const trimmed = name.trim();
    if (!trimmed) {
      setError('Give the token a name, so you can tell it apart later.');
      nameField.current?.focus();
      return;
    }
    running.current = true;
    locked.current = true;
    setBusy(true);
    setError(undefined);
    setNote(undefined);
    const days = EXPIRY_CHOICES.find((choice) => choice.value === expiry)?.days ?? 30;
    let waited = false;
    // The server may still make the token, so the request is not aborted: its answer is taken whenever it comes.
    const timer = setTimeout(() => {
      waited = true;
      locked.current = false;
      setStalled(true);
      setNote('No answer yet. The token may still be made: if you close this, check the list before you try again.');
      onUnknown();
    }, CREATE_TIMEOUT_MS);
    const answer = await createToken({ name: trimmed, scope, expiresInDays: days });
    clearTimeout(timer);
    // Closed while the request was out. `locked` may belong to a new form by now, so it is left alone.
    if (!mounted.current) {
      if (!answer.ok) return onUnknown();
      onLate(answer.value.token);
      toast(`“${answer.value.token.name}” was made after all. Its secret can’t be shown, so revoke it.`);
      return;
    }
    running.current = false;
    setBusy(false);
    setStalled(false);
    setNote(undefined);
    if (!answer.ok) {
      locked.current = false;
      // After a long wait a failure doesn't say that nothing was made.
      if (waited) onUnknown();
      setNote(troubleText(answer.trouble, 'make the token'));
      return;
    }
    onCreated({ token: answer.value.token, secret: answer.value.secret });
  };

  const hint = SCOPE_CHOICES.find((choice) => choice.value === scope)?.hint;
  return (
    <form noValidate onSubmit={(event) => void submit(event)} aria-busy={busy || undefined} className="flex flex-col">
      <Dialog.Title className="text-section text-text-primary">Create token</Dialog.Title>
      <Dialog.Description className="mt-2 text-reading text-text-secondary">
        A token lets a script or an AI agent use Thrustq as you, in this workspace.
      </Dialog.Description>
      <div className="mt-4 flex flex-col gap-4">
        <Field label="Name" error={error} hint="What it is for, for example “Claude on my laptop”.">
          <TextInput
            ref={nameField}
            value={name}
            maxLength={80}
            autoComplete="off"
            autoFocus
            readOnly={busy}
            onChange={(event) => {
              setName(event.target.value);
              setError(undefined);
            }}
          />
        </Field>
        <div className="flex flex-col gap-1.5">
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
        <div className="flex flex-col gap-1.5">
          <span className="text-small-medium text-text-secondary">Expires in</span>
          <SegmentedControl
            label="Expires in"
            options={EXPIRY_CHOICES.map(({ value, label }) => ({ value, label }))}
            value={expiry}
            onValueChange={setExpiry}
            className="self-start"
          />
        </div>
      </div>
      <Fold className="pt-4">
        {note ? (
          <p role="alert" className="m-0 text-small text-danger-text">
            {note}
          </p>
        ) : null}
      </Fold>
      <div className="mt-6 flex items-center justify-end gap-2">
        <Button type="button" variant="secondary" onClick={onCancel} aria-disabled={busy && !stalled}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" aria-disabled={busy} aria-busy={busy || undefined}>
          Create token
        </Button>
      </div>
    </form>
  );
}

/** The secret, once. A browser that refuses the clipboard leaves the field selected to copy by hand. */
function Reveal({ fresh, onDone }: { fresh: Fresh; onDone: () => void }) {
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
    <div className={cx(arrival, 'flex flex-col')}>
      <Dialog.Title className="text-section text-text-primary">Copy “{fresh.token.name}” now</Dialog.Title>
      <Dialog.Description className="mt-2 text-reading text-text-secondary">
        Copy it now. You won’t be able to see it again.
      </Dialog.Description>
      <div className="mt-4 flex items-center gap-2">
        <TextInput
          ref={field}
          readOnly
          aria-label="Token"
          value={fresh.secret}
          spellCheck={false}
          autoComplete="off"
          onFocus={(event) => event.currentTarget.select()}
          className="min-w-0 flex-1 [&_input]:font-mono [&_input]:text-small"
        />
        <Button type="button" variant="secondary" icon={copied ? IconCheck : IconCopy} onClick={() => void copy()}>
          {copied ? 'Copied' : 'Copy'}
        </Button>
      </div>
      <Fold className="pt-2">
        {refused ? (
          <p role="status" className="m-0 text-small text-text-secondary">
            Your browser blocked copying. Copy the token above by hand.
          </p>
        ) : null}
      </Fold>
      <div className="mt-6 flex justify-end">
        <Button type="button" variant="primary" onClick={onDone}>
          Done
        </Button>
      </div>
    </div>
  );
}

/** The token whose revoking is being confirmed. */
type Revoking = { id: string; name: string; returnFocus: RefObject<HTMLElement | null> };

/** The columns after the name; a phone has no room for them, so there their words stand under the name. */
const COLUMNS = ['Workspace', 'Access', 'Created', 'Last used', 'Expires'] as const;

function TokenList({
  state,
  onRetry,
  onRevoked,
  onCreate,
}: {
  state: State;
  onRetry: () => void;
  onRevoked: (id: string) => void;
  onCreate: () => void;
}) {
  const ids = state.status === 'ready' ? state.tokens.map((token) => token.id) : null;
  const rows = useFocusAfterRemoval(ids);
  const box = useRef<HTMLDivElement>(null);
  useListMotion(box, ids);
  const phone = usePhone();
  const [revoking, setRevoking] = useState<Revoking | null>(null);
  const dialog = useKeptDialog(revoking);

  const revoke = async ({ id, name }: Revoking) => {
    const answer = await revokeToken(id);
    if (!answer.ok) {
      toast(troubleText(answer.trouble, `revoke ${name}`));
      throw new Error('revoke failed');
    }
    toast(`Revoked ${name}`);
    onRevoked(id);
  };

  if (state.status === 'loading') return <p className="m-0 text-small text-text-tertiary">Loading…</p>;
  if (state.status === 'failed') {
    return (
      <p className={cx(arrival, 'm-0 text-small text-text-secondary')}>
        Couldn’t load your tokens.{' '}
        <Button variant="text" size="small" onClick={onRetry}>
          Try again
        </Button>
      </p>
    );
  }

  const target = dialog.target;
  return (
    <>
      {/* The box stays when the last row goes, so that row can fade out. */}
      <div ref={box} className="relative">
        {state.tokens.length === 0 ? (
          <div className={cx(arrival, 'flex flex-col items-start gap-3')}>
            <p className="m-0 max-w-120 text-reading text-text-secondary">
              No API tokens yet. Create one to let a script or an AI agent use Thrustq as you.
            </p>
            <div className="flex items-center gap-3">
              <Button type="button" onClick={onCreate}>
                Create token
              </Button>
              <a
                href={GUIDE_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="rounded-xs text-small text-accent-text underline outline-offset-2 focus-visible:outline-2 focus-visible:outline-accent-focus focus-visible:outline-solid"
              >
                How tokens work
              </a>
            </div>
          </div>
        ) : (
          // `relative`: the `sr-only` "Actions" heading is placed from here, or it would widen the page.
          <div className={cx(arrival, 'relative -mx-2 overflow-x-auto')}>
            <table aria-label="Your tokens" className="w-full border-collapse text-left">
              <thead className="max-md:sr-only">
                <tr className="text-small-medium text-text-tertiary">
                  <th scope="col" className="px-2 pb-1 font-normal">
                    Name
                  </th>
                  {!phone &&
                    COLUMNS.map((heading) => (
                      <th key={heading} scope="col" className="px-2 pb-1 font-normal">
                        {heading}
                      </th>
                    ))}
                  <th scope="col" className="px-2 pb-1">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody onFocus={rows.onFocus}>
                {state.tokens.map((token) => (
                  <TokenRow key={token.id} token={token} phone={phone} onRevoke={setRevoking} />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      <ConfirmDialog
        open={dialog.open}
        onOpenChange={(open) => {
          if (!open) setRevoking(null);
        }}
        tone="danger"
        title={`Revoke “${target?.name}”?`}
        confirmLabel={`Revoke ${target?.name}`}
        returnFocus={target?.returnFocus}
        onConfirm={() => (target ? revoke(target) : undefined)}
      >
        Anything using it stops working right away. This can’t be undone.
      </ConfirmDialog>
    </>
  );
}

function TokenRow({
  token,
  phone,
  onRevoke,
}: {
  token: ApiToken;
  phone: boolean;
  onRevoke: (revoking: Revoking) => void;
}) {
  const button = useRef<HTMLButtonElement>(null);
  const expired = isExpired(token);
  const workspace = token.workspace?.name ?? 'No longer a member';
  const cell = 'px-2 py-1.5 text-text-secondary';

  return (
    <tr data-row={token.id} data-motion-key={token.id} className="text-body text-text-primary hover:bg-surface-pressed">
      <th scope="row" className="rounded-l-md px-2 py-1.5 font-normal">
        <span className="block max-w-48 truncate max-md:max-w-none max-md:whitespace-normal max-md:wrap-anywhere">
          {token.name}
        </span>
        {phone && (
          <span className="block text-small text-text-tertiary">
            {workspace} · {scopeLabel(token.scope)} · Created {dateText(token.createdAt)} · Last used{' '}
            {lastUsedText(token.lastUsedAt)} ·{' '}
            {expired ? expiresText(token.expiresAt) : `Expires ${expiresText(token.expiresAt)}`}
          </span>
        )}
      </th>
      {!phone && (
        <>
          <td className={cx(cell, 'max-w-36 truncate')}>{workspace}</td>
          <td className={cell}>{scopeLabel(token.scope)}</td>
          <td className={cell}>{dateText(token.createdAt)}</td>
          <td className={cell}>{lastUsedText(token.lastUsedAt)}</td>
          <td className={cx(cell, expired && 'text-text-tertiary')}>{expiresText(token.expiresAt)}</td>
        </>
      )}
      <td className="w-px rounded-r-md py-1 pr-1 text-right">
        <Button
          ref={button}
          variant="danger-text"
          size="small"
          aria-haspopup="dialog"
          aria-label={`Revoke ${token.name}`}
          onClick={() => onRevoke({ id: token.id, name: token.name, returnFocus: button })}
        >
          Revoke
        </Button>
      </td>
    </tr>
  );
}

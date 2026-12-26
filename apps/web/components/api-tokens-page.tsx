// biome-ignore-all lint/a11y/noRedundantRoles: the table stacks on a phone, and some browsers then drop its roles
'use client';

import { Dialog } from '@base-ui/react/dialog';
import { IconAlertTriangle, IconCheck, IconCopy, IconDots, IconKey, IconPlus, IconTrash } from '@tabler/icons-react';
import type { ApiToken, ApiTokenScope } from '@thrustq/shared';
import { type FormEvent, type RefObject, useEffect, useId, useRef, useState } from 'react';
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
import { toast } from '../lib/toast';
import { useFocusAfterRemoval } from '../lib/use-focus-after-removal';
import { Button } from './button';
import { ConfirmDialog } from './confirm-dialog';
import { CopyAddress } from './copy-address';
import { DialogPopup } from './dialog-popup';
import { EmptyBody } from './empty-state';
import { Field } from './field';
import { HeaderButton } from './header-button';
import { IconButton } from './icon-button';
import { listHeadClass, listTableClass } from './list-head';
import { DropdownMenu } from './menu';
import { scrimClass } from './overlay';
import { SegmentedControl } from './segmented-control';
import { SettingsLayout, settingsCard, settingsSection } from './settings-layout';
import { ShellContent } from './shell-content';
import { ShellHeader } from './shell-header';
import { TextInput, textControlEdge } from './text-input';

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
          <HeaderButton type="button" icon={IconPlus} onClick={open}>
            Create token
          </HeaderButton>
        }
      />
      <ShellContent>
        <SettingsLayout>
          <p className="m-0 max-w-560 text-reading text-text-secondary">
            A token acts as you, in the workspace you make it in. Treat tokens like passwords.
          </p>
          <TokenList
            state={state}
            onRetry={() => setAttempt((count) => count + 1)}
            onRevoked={removed}
            onCreate={open}
          />
          <McpServer />
        </SettingsLayout>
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

const MCP_GUIDE_URL = 'https://github.com/Hagrid862/Thrustq/blob/dev/docs/guides/mcp.md';

/** What a token is for most often: the address of the built-in MCP server (#406), for an AI agent. */
function McpServer() {
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} className={settingsSection}>
      <div className="flex flex-col gap-8">
        <h2 id={headingId} className="m-0 text-section text-text-primary">
          Connect an AI agent
        </h2>
        <p className="m-0 text-body text-text-secondary">
          Agents such as Claude Code read and change issues through this MCP server, with one of your tokens in the
          <code className="font-mono"> Authorization: Bearer</code> header.{' '}
          <a
            href={MCP_GUIDE_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="rounded-4 text-accent-text underline outline-offset-2 focus-visible:outline-2 focus-visible:outline-accent-focus focus-visible:outline-solid"
          >
            Setup guide
          </a>
        </p>
      </div>
      <CopyAddress path="/api/mcp" label="MCP server address" copied="Address copied" />
    </section>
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
        <DialogPopup
          finalFocus={returnFocus}
          className="flex w-400 flex-col p-16 max-h-[calc(100dvh-var(--space-16))] overflow-y-auto"
        >
          <CreateTokenSteps
            locked={locked}
            onClose={() => onOpenChange(false)}
            onCreated={onCreated}
            onUnknown={onUnknown}
          />
        </DialogPopup>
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
    <form
      noValidate
      onSubmit={(event) => void submit(event)}
      aria-busy={busy || undefined}
      className="flex min-h-0 flex-col"
    >
      <Dialog.Title className="text-section text-text-primary">Create token</Dialog.Title>
      {/* Only this part scrolls, so Cancel and the submit stay in sight. The side padding keeps the focus rings whole. */}
      <div className="relative -mx-16 mt-8 min-h-0 scroll-py-4 overflow-y-auto px-16 pb-4">
        <Dialog.Description className="m-0 text-reading text-text-secondary">
          A token lets a script or an AI agent use Thrustq as you, in this workspace.
        </Dialog.Description>
        <div className="mt-16 flex flex-col gap-16">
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
      </div>
      {note && (
        <p role="alert" className="mt-16 mb-0 text-small text-danger-text">
          {note}
        </p>
      )}
      <div className="mt-12 flex shrink-0 items-center justify-end gap-8">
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
    <div className="flex flex-col">
      <Dialog.Title className="text-section text-text-primary">Copy “{fresh.token.name}” now</Dialog.Title>
      <Dialog.Description className="mt-8 text-reading text-text-secondary">
        Copy it now. You won’t be able to see it again.
      </Dialog.Description>
      <div className="mt-16 flex items-center gap-8">
        <input
          ref={field}
          readOnly
          aria-label="Token"
          value={fresh.secret}
          spellCheck={false}
          autoComplete="off"
          onFocus={(event) => event.currentTarget.select()}
          className={cx('h-input max-md:h-44 min-w-0 flex-1 px-8 font-mono', textControlEdge, 'text-small')}
        />
        <Button
          type="button"
          variant="secondary"
          icon={copied ? IconCheck : IconCopy}
          className="min-h-input max-md:h-44"
          onClick={() => void copy()}
        >
          {copied ? 'Copied' : 'Copy'}
        </Button>
      </div>
      {refused && (
        <p role="status" className="mt-8 mb-0 text-small text-text-secondary">
          Your browser blocked copying. Copy the token above by hand.
        </p>
      )}
      <div className="mt-16 flex justify-end">
        <Button type="button" onClick={onDone}>
          Done
        </Button>
      </div>
    </div>
  );
}

/**
 * A phone has no room for seven columns: each token stacks, its name and "Revoke" on the first line and every value on
 * its own, named by its column. The roles keep it a table for a screen reader, which some browsers drop with the
 * table's own display.
 */
// On a phone a two-column list: the labels in one column, the values beside them.
const stackedCell =
  'px-8 py-8 text-text-secondary max-md:col-span-2 max-md:grid max-md:grid-cols-[88px_minmax(0,1fr)] max-md:gap-x-8 max-md:whitespace-normal max-md:p-0 max-md:py-2 max-md:text-small max-md:before:text-text-tertiary max-md:before:content-[attr(data-label)]';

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
  const rows = useFocusAfterRemoval(state.status === 'ready' ? state.tokens.map((token) => token.id) : null);
  if (state.status === 'loading') return <p className="m-0 py-8 text-small text-text-tertiary">Loading…</p>;
  if (state.status === 'failed') {
    return (
      <EmptyBody icon={IconAlertTriangle} sentence="Couldn’t load your tokens" hint="Try again in a moment.">
        <Button onClick={onRetry}>Try again</Button>
      </EmptyBody>
    );
  }
  if (state.tokens.length === 0) {
    return (
      // Centred on both axes in what the intro leaves, like the other empty states.
      <EmptyBody
        icon={IconKey}
        sentence="No API tokens yet"
        hint="Create one to let a script or an AI agent use Thrustq as you."
        className="flex-1"
      >
        <div className="flex items-center gap-12">
          <Button type="button" variant="primary" icon={IconPlus} onClick={onCreate}>
            Create token
          </Button>
          <a
            href={GUIDE_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="rounded-4 text-small text-accent-text underline outline-offset-2 focus-visible:outline-2 focus-visible:outline-accent-focus focus-visible:outline-solid"
          >
            How tokens work
          </a>
        </div>
      </EmptyBody>
    );
  }
  return (
    // `relative`: the `sr-only` "Actions" heading is absolute, and would widen the page from outside this box.
    <div className={cx(settingsCard, 'relative overflow-x-auto p-8 max-md:p-0')}>
      <table
        role="table"
        aria-label="Your tokens"
        className={cx(listTableClass, 'whitespace-nowrap text-left max-md:block')}
      >
        <thead role="rowgroup" className="max-md:sr-only">
          <tr role="row">
            {['Name', 'Workspace', 'Access', 'Created', 'Last used', 'Expires'].map((heading) => (
              <th key={heading} role="columnheader" scope="col" className={cx(listHeadClass, 'px-8')}>
                {heading}
              </th>
            ))}
            <th role="columnheader" scope="col" className={cx(listHeadClass, 'px-8')}>
              <span className="sr-only">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody role="rowgroup" onFocus={rows.onFocus} className="max-md:block">
          {state.tokens.map((token) => (
            <TokenRow key={token.id} token={token} onRevoked={() => onRevoked(token.id)} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function TokenRow({ token, onRevoked }: { token: ApiToken; onRevoked: () => void }) {
  const expired = isExpired(token);
  const [revoking, setRevoking] = useState(false);
  const more = useRef<HTMLButtonElement>(null);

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
    <tr
      role="row"
      data-row={token.id}
      className="text-body text-text-primary hover:bg-surface-hover max-md:grid max-md:grid-cols-[minmax(0,1fr)_auto] max-md:gap-x-8 max-md:border-border-default max-md:px-16 max-md:py-12 max-md:not-last:border-b"
    >
      <th
        role="rowheader"
        scope="row"
        className="max-w-160 truncate rounded-l-8 px-8 py-8 font-normal max-md:col-start-1 max-md:row-start-1 max-md:max-w-none max-md:self-center max-md:p-0 max-md:text-body-medium"
      >
        {token.name}
      </th>
      <td role="cell" data-label="Workspace " className={cx(stackedCell, 'max-w-160 truncate max-md:max-w-none')}>
        {token.workspace?.name ?? 'No longer a member'}
      </td>
      <td role="cell" data-label="Access " className={stackedCell}>
        {scopeLabel(token.scope)}
      </td>
      <td role="cell" data-label="Created " className={stackedCell}>
        {dateText(token.createdAt)}
      </td>
      <td role="cell" data-label="Last used " className={stackedCell}>
        {lastUsedText(token.lastUsedAt)}
      </td>
      <td role="cell" data-label="Expires " className={cx(stackedCell, expired && 'text-text-tertiary!')}>
        {expiresText(token.expiresAt)}
      </td>
      <td role="cell" className="rounded-r-8 px-8 py-4 text-right max-md:col-start-2 max-md:row-start-1 max-md:p-0">
        <DropdownMenu
          label={`Actions for ${token.name}`}
          align="end"
          items={[
            {
              id: 'actions',
              items: [
                { id: 'revoke', label: 'Revoke…', icon: IconTrash, tone: 'danger', onSelect: () => setRevoking(true) },
              ],
            },
          ]}
          trigger={
            <IconButton
              ref={more}
              icon={IconDots}
              label={`More for ${token.name}`}
              size="small"
              className="touch-target"
            />
          }
        />
        <ConfirmDialog
          open={revoking}
          onOpenChange={setRevoking}
          returnFocus={more}
          tone="danger"
          title={`Revoke “${token.name}”?`}
          confirmLabel={`Revoke ${token.name}`}
          onConfirm={revoke}
        >
          Anything using it stops working right away. This can’t be undone.
        </ConfirmDialog>
      </td>
    </tr>
  );
}

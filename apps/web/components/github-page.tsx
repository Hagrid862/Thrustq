'use client';

import { IconAlertTriangle } from '@tabler/icons-react';
import {
  DEFAULT_GIT_BRANCH_FORMAT,
  type GithubIntegration,
  type GithubIntegrationWithSecret,
  gitBranchFormatSchema,
  gitBranchName,
} from '@thrustq/shared';
import { type FormEvent, useEffect, useState } from 'react';
import { cx } from '../lib/cx';
import { selectBranchFormat } from '../lib/git/branch';
import {
  connectGithub,
  disconnectGithub,
  githubTrouble,
  readGithub,
  rotateGithubSecret,
  saveBranchFormat,
  setLinkCommits,
} from '../lib/git/github';
import { copyWithToast } from '../lib/issue/copy';
import { useQuery, useStoreStatus, useWorkspaceRole } from '../lib/store';
import { useConnectionGuard, useSyncIdentity, useSyncStatus } from '../lib/sync/provider';
import { toast } from '../lib/toast';
import { whenText } from '../lib/webhook/webhooks';
import { Button } from './button';
import { ConfirmDialog } from './confirm-dialog';
import { EmptyBody } from './empty-state';
import { Field } from './field';
import { IntegrationHeading, integrationCard } from './integration-card';
import { SentryConnection } from './sentry-connection';
import { SettingsLayout } from './settings-layout';
import { ShellContent } from './shell-content';
import { ShellHeader } from './shell-header';
import { ShellNotFound } from './shell-not-found';
import { ShellPlaceholder } from './shell-placeholder';
import { TextInput } from './text-input';
import { Toggle } from './toggle';

const TITLE = 'Integrations';

const GUIDE_URL = 'https://github.com/Hagrid862/Thrustq/blob/dev/docs/guides/github.md';

const link =
  'rounded-4 text-accent-text underline outline-offset-2 focus-visible:outline-2 focus-visible:outline-accent-focus focus-visible:outline-solid';

/**
 * The "Integrations" page: GitHub and GitLab (#693, no Figma frame: built from `docs/design` with the Webhooks page): connect the workspace's
 * repository webhook, its payload URL and secret, whether commits are linked, and the branch name format. Owners only, as
 * the Webhooks page decides it.
 */
export function GithubPage() {
  const identity = useSyncIdentity();
  const status = useStoreStatus();
  const sync = useSyncStatus();
  const role = useWorkspaceRole(identity?.userId);

  if (!identity || status !== 'ready') return <ShellPlaceholder title={TITLE} />;
  if (role === 'owner') {
    return (
      <>
        <ShellHeader title={TITLE} />
        <ShellContent>
          <SettingsLayout page="integrations">
            <Connection />
            <BranchFormat />
            <SentryConnection />
          </SettingsLayout>
        </ShellContent>
      </>
    );
  }
  if (role !== null || sync.hasCopy) return <ShellNotFound />;
  return <ShellPlaceholder title={TITLE} />;
}

type State = { status: 'loading' } | { status: 'failed' } | { status: 'ready'; integration: GithubIntegration | null };

function Connection() {
  const [state, setState] = useState<State>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  // The only place the secret is kept: leaving the page drops it. It belongs to the integration it was made for.
  const [shown, setShown] = useState<{ integrationId: string; secret: string; gitlabToken: string } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    readGithub(controller.signal).then((answer) => {
      if (controller.signal.aborted) return;
      if (answer.ok) {
        setState({ status: 'ready', integration: answer.value.integration });
        return;
      }
      // A later read that fails keeps what the page shows, the secret too.
      setState((previous) => (previous.status === 'ready' ? previous : { status: 'failed' }));
      // `attempt` re-runs it, for "Try again" and "Check again".
      if (attempt > 0) toast(githubTrouble(answer, 'check GitHub'), { kind: 'rollback' });
    });
    return () => controller.abort();
  }, [attempt]);

  const show = (integration: GithubIntegration | null) => setState({ status: 'ready', integration });
  const reveal = (made: GithubIntegrationWithSecret) => {
    show(made.integration);
    setShown({ integrationId: made.integration.id, secret: made.secret, gitlabToken: made.gitlabToken });
  };
  const readAgain = () => setAttempt((count) => count + 1);

  const connect = async () => {
    if (busy) return;
    setBusy(true);
    const answer = await connectGithub();
    setBusy(false);
    if (answer.ok) reveal(answer.value);
    else if (answer.conflict) readAgain();
    else toast(githubTrouble(answer, 'connect GitHub'), { kind: 'rollback' });
  };

  const rotate = async () => {
    const answer = await rotateGithubSecret();
    // Disconnected somewhere else: the page reads what there is now.
    if (!answer.ok && answer.gone) return readAgain();
    if (!answer.ok) {
      toast(githubTrouble(answer, 'make a new secret'), { kind: 'rollback' });
      throw new Error('rotate failed');
    }
    reveal(answer.value);
  };

  const disconnect = async () => {
    const answer = await disconnectGithub();
    if (!answer.ok && answer.gone) return readAgain();
    if (!answer.ok) {
      toast(githubTrouble(answer, 'disconnect GitHub'), { kind: 'rollback' });
      throw new Error('disconnect failed');
    }
    setShown(null);
    show(null);
    toast('GitHub disconnected');
  };

  const toggleCommits = async (linkCommits: boolean) => {
    if (busy) return;
    setBusy(true);
    const answer = await setLinkCommits(linkCommits);
    setBusy(false);
    if (answer.ok) show(answer.value);
    else if (answer.gone) readAgain();
    else toast(githubTrouble(answer, 'change this'), { kind: 'rollback' });
  };

  if (state.status === 'loading') return <p className="m-0 text-small text-text-tertiary">Loading…</p>;
  if (state.status === 'failed') {
    return (
      <section aria-label="Connection">
        <EmptyBody
          compact
          icon={IconAlertTriangle}
          sentence="Couldn’t load the GitHub connection"
          hint="Try again in a moment."
        >
          <Button size="small" onClick={readAgain}>
            Try again
          </Button>
        </EmptyBody>
      </section>
    );
  }

  const { integration } = state;
  const made = shown && shown.integrationId === integration?.id ? shown : null;
  const intro = (
    <p className="m-0 max-w-560 text-body text-text-secondary">
      Pull requests and commits that name an issue ID link to the issue and move its status. It uses a repository
      webhook.{' '}
      <a href={GUIDE_URL} target="_blank" rel="noopener noreferrer" className={link}>
        How it works
      </a>
    </p>
  );
  if (!integration) {
    return (
      <section aria-label="Connection" className={cx(integrationCard, 'flex flex-col items-start gap-12')}>
        <IntegrationHeading name="GitHub and GitLab" status="Not connected" />
        {intro}
        <Button type="button" variant="primary" aria-disabled={busy || undefined} onClick={() => void connect()}>
          Connect GitHub
        </Button>
      </section>
    );
  }
  return (
    // GitHub, GitLab and what holds for both, each on its card like the page's other integrations.
    <section aria-label="Connection" className="flex flex-col gap-16">
      <div className={cx(integrationCard, 'flex flex-col gap-16')}>
        <IntegrationHeading name="GitHub" status={integration.paused ? 'Paused' : 'Connected'} />
        {intro}
        {integration.paused && (
          <p role="alert" className="m-0 max-w-560 text-small text-danger-text">
            Deliveries are refused: the owner who made this secret is no longer an owner. Rotate the secret and give
            GitHub or GitLab the new one.
          </p>
        )}
        <CopyRow label="Payload URL" value={integration.webhookUrl} copied="Payload URL copied" />
        {made !== null && (
          <div className="flex flex-col gap-6">
            <CopyRow label="Secret" value={made.secret} copied="Secret copied" />
            <p className="m-0 text-small text-text-secondary">Copy it now. It is not shown again.</p>
          </div>
        )}
        <ol className="m-0 flex max-w-560 list-decimal flex-col gap-4 pl-20 text-body text-text-secondary">
          <li>In the repository on GitHub, open Settings, then Webhooks, then Add webhook.</li>
          <li>Paste the payload URL and the secret, and set the content type to application/json.</li>
          <li>Choose “Let me select individual events”: Pull requests, Pull request reviews and Pushes.</li>
        </ol>
      </div>
      <div className={cx(integrationCard, 'flex flex-col gap-16')}>
        <IntegrationHeading name="GitLab" />
        <p className="m-0 max-w-560 text-body text-text-secondary">
          For merge requests, add a webhook in the GitLab project or group with this URL and the secret token, for push
          events and merge request events.{' '}
          {made === null && 'The token was shown with the secret; rotate the secret to see a new one.'}
        </p>
        <CopyRow label="GitLab URL" value={integration.gitlabWebhookUrl} copied="GitLab URL copied" />
        {made !== null && (
          <div className="flex flex-col gap-6">
            <CopyRow label="GitLab secret token" value={made.gitlabToken} copied="GitLab secret token copied" />
            <p className="m-0 text-small text-text-secondary">Copy it now. It is not shown again.</p>
          </div>
        )}
      </div>
      <div className={cx(integrationCard, 'flex flex-col gap-16')}>
        <p className="m-0 flex flex-wrap items-center gap-8 text-small text-text-secondary">
          {integration.lastDeliveryAt
            ? `Last delivery: ${whenText(integration.lastDeliveryAt)}`
            : 'Nothing received yet.'}
          <Button variant="text" onClick={readAgain}>
            Check again
          </Button>
        </p>
        <Toggle
          label="Link commits"
          description="A pushed commit with a magic word and an issue ID, such as “fixes WEB-42”, links to the issue."
          checked={integration.linkCommits}
          aria-disabled={busy || undefined}
          onChange={(event) => void toggleCommits(event.currentTarget.checked)}
        />
        <div className="flex flex-wrap items-center gap-8">
          <ConfirmDialog
            title="Make a new secret?"
            confirmLabel="Make new secret"
            onConfirm={rotate}
            trigger={<Button variant="secondary">Rotate secret</Button>}
          >
            The old secret and GitLab token stop working at once. Deliveries fail until you give GitHub or GitLab the
            new one.
          </ConfirmDialog>
          <ConfirmDialog
            tone="danger"
            title="Disconnect GitHub?"
            confirmLabel="Disconnect"
            onConfirm={disconnect}
            trigger={<Button variant="danger-text">Disconnect</Button>}
          >
            Deliveries from GitHub and GitLab are refused from now on. Links already on issues stay.
          </ConfirmDialog>
        </div>
      </div>
    </section>
  );
}

function CopyRow({ label, value, copied }: { label: string; value: string; copied: string }) {
  return (
    <div className="flex items-end gap-8">
      <Field label={label} className="min-w-0 flex-1">
        {/* A value to copy, not to type: the monospace face tells it apart, and a long one ends in an ellipsis. */}
        <TextInput
          readOnly
          value={value}
          onFocus={(event) => event.currentTarget.select()}
          className="font-mono text-ellipsis"
        />
      </Field>
      <Button
        type="button"
        variant="secondary"
        aria-label={`Copy ${label.toLowerCase()}`}
        className="min-h-input max-md:h-44"
        onClick={() => void copyWithToast(value, copied)}
      >
        Copy
      </Button>
    </div>
  );
}

const SAMPLE = { key: 'WEB-42', title: 'Filter chips', name: 'Kim Doe', email: 'kim@example.com' };

function BranchFormat() {
  const stored = useQuery('git-branch-format', selectBranchFormat);
  const { online } = useConnectionGuard();
  const [typed, setTyped] = useState<string | null>(null);
  /** What was saved, until the pull brings it. */
  const [saved, setSaved] = useState<{ format: string; replaces: string } | null>(null);
  const [problem, setProblem] = useState<string>();
  const [pending, setPending] = useState(false);
  if (saved && saved.replaces !== stored) setSaved(null);
  const current = saved?.format ?? stored;
  const value = typed ?? current;
  const parsed = gitBranchFormatSchema.safeParse(value);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (pending) return;
    if (!parsed.success) {
      setProblem(parsed.error.issues[0]?.message);
      return;
    }
    setPending(true);
    const answer = await saveBranchFormat(parsed.data);
    setPending(false);
    if (!answer.ok) {
      setProblem(githubTrouble(answer, 'save the format'));
      return;
    }
    setSaved({ format: answer.value.branchFormat, replaces: stored });
    setTyped(null);
    toast('Branch format saved');
  };

  return (
    <form
      noValidate
      onSubmit={submit}
      aria-label="Branch name format"
      className={cx(integrationCard, 'flex flex-col items-start gap-12')}
    >
      <IntegrationHeading name="Branch names" />
      <Field
        label="Branch name format"
        hint={`Used by “Copy git branch name”. {username}, {key} and {title}; the default is ${DEFAULT_GIT_BRANCH_FORMAT}.`}
        error={problem}
        className="w-480 max-w-full"
      >
        {/* The field-and-Save pattern of the other settings (`RenameForm`). */}
        <div className="flex items-center gap-8">
          <TextInput
            value={value}
            autoComplete="off"
            spellCheck={false}
            onChange={(event) => {
              setTyped(event.target.value);
              setProblem(undefined);
            }}
            className="min-w-0 flex-1"
          />
          <Button
            type="submit"
            className="min-h-input shrink-0 max-md:h-44"
            aria-disabled={pending || !online || undefined}
          >
            {pending ? 'Saving…' : 'Save'}
          </Button>
        </div>
      </Field>
      {parsed.success && (
        <p className="m-0 text-small text-text-secondary [overflow-wrap:anywhere]">
          Example: <code className="font-mono">{gitBranchName(parsed.data, SAMPLE)}</code>
        </p>
      )}
    </form>
  );
}

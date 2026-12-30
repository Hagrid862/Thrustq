'use client';

import {
  DEFAULT_GIT_BRANCH_FORMAT,
  type GithubIntegration,
  type GithubIntegrationWithSecret,
  gitBranchFormatSchema,
  gitBranchName,
} from '@thrustq/shared';
import { type FormEvent, type ReactNode, useEffect, useRef, useState } from 'react';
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
import { useNeedsConnectionText } from '../lib/sync/use-needs-connection-text';
import { toast } from '../lib/toast';
import { whenText } from '../lib/webhook/webhooks';
import { Fold } from './appear';
import { Button } from './button';
import { ConfirmDialog } from './confirm-dialog';
import { Field } from './field';
import { GithubAppSection } from './github-app-section';
import { SentryConnection } from './sentry-connection';
import { SettingsColumns, SettingsPageColumn, SettingsPlaceholder } from './settings-page';
import { arrival, besideField, SettingsMessage, SettingsSection } from './settings-section';
import { ShellContent } from './shell-content';
import { ShellHeader } from './shell-header';
import { ShellNotFound } from './shell-not-found';
import { TextInput } from './text-input';
import { Toggle } from './toggle';

const TITLE = 'Integrations';

const GUIDE_URL = 'https://github.com/Hagrid862/Thrustq/blob/dev/docs/guides/github.md';

const link =
  'rounded-xs text-accent-text underline outline-offset-2 focus-visible:outline-2 focus-visible:outline-accent-focus focus-visible:outline-solid';

/**
 * The "Integrations" page: GitHub and GitLab (#693, no Figma frame: built from `docs/design` with the Webhooks page): the
 * workspace's GitHub App (`github-app-section.tsx`), and the repository webhook, its payload URL and secret, whether commits are linked, and the branch name format. Owners only, as
 * the Webhooks page decides it.
 */
export function GithubPage() {
  const identity = useSyncIdentity();
  const status = useStoreStatus();
  const sync = useSyncStatus();
  const role = useWorkspaceRole(identity?.userId);

  if (!identity || status !== 'ready') return <SettingsPlaceholder title={TITLE} />;
  if (role === 'owner') {
    return (
      <>
        <ShellHeader title={TITLE} />
        <ShellContent>
          <SettingsPageColumn>
            <SettingsColumns
              side={
                <>
                  <BranchFormat />
                  <SentryConnection />
                </>
              }
            >
              <GithubAppSection />
              <Connection />
            </SettingsColumns>
          </SettingsPageColumn>
        </ShellContent>
      </>
    );
  }
  if (role !== null || sync.hasCopy) return <ShellNotFound />;
  return <SettingsPlaceholder title={TITLE} />;
}

type State = { status: 'loading' } | { status: 'failed' } | { status: 'ready'; integration: GithubIntegration | null };

function Connection() {
  const [state, setState] = useState<State>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  // The only place the secret is kept: leaving the page drops it. It belongs to the integration it was made for.
  const [shown, setShown] = useState<{ integrationId: string; secret: string; gitlabToken: string } | null>(null);
  const [busy, setBusy] = useState(false);
  // Which confirmation is open. The dialogs stay outside what they change, so they close with their motion.
  const [asking, setAsking] = useState<'rotate' | 'disconnect' | null>(null);
  const rotateButton = useRef<HTMLButtonElement>(null);
  const disconnectButton = useRef<HTMLButtonElement>(null);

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

  const tile = (content: ReactNode) => (
    <SettingsSection title="Repository webhook" headingId="github-heading" label="Connection">
      {content}
    </SettingsSection>
  );
  if (state.status === 'loading') return tile(<p className="m-0 text-small text-text-tertiary">Loading…</p>);
  if (state.status === 'failed') {
    return tile(
      <p className={cx(arrival, 'm-0 text-small text-text-secondary')}>
        Couldn’t load the GitHub connection.{' '}
        <Button variant="text" size="small" onClick={readAgain}>
          Try again
        </Button>
      </p>,
    );
  }

  const { integration } = state;
  const made = shown && shown.integrationId === integration?.id ? shown : null;
  const intro = (
    <p className="m-0 max-w-140 text-small text-text-secondary">
      Without an app: a webhook added by hand, for one GitHub repository or a GitLab project. Pull requests and commits
      that name an issue ID link to the issue and move its status.{' '}
      <a href={GUIDE_URL} target="_blank" rel="noopener noreferrer" className={link}>
        How it works
      </a>
    </p>
  );
  return (
    <SettingsSection title="Repository webhook" headingId="github-heading" label="Connection">
      {!integration ? (
        <div key="off" className={cx(arrival, 'flex flex-col items-start gap-3')}>
          {intro}
          <Button type="button" aria-disabled={busy || undefined} onClick={() => void connect()}>
            Connect GitHub
          </Button>
        </div>
      ) : (
        <div key="on" className={cx(arrival, 'flex flex-col gap-3')}>
          {intro}
          <Fold outer="-mt-3" className="pt-3">
            {integration.paused ? (
              <p role="alert" className="m-0 max-w-140 text-small text-danger-text">
                Deliveries are refused: the owner who made this secret is no longer an owner. Rotate the secret and give
                GitHub or GitLab the new one.
              </p>
            ) : null}
          </Fold>
          <CopyRow label="Payload URL" value={integration.webhookUrl} copied="Payload URL copied" />
          <Fold outer="-mt-3" className="pt-3">
            {made !== null ? (
              <div className="flex flex-col gap-1.5">
                <CopyRow label="Secret" value={made.secret} copied="Secret copied" />
                <p className="m-0 text-small text-text-secondary">Copy it now. It is not shown again.</p>
              </div>
            ) : null}
          </Fold>
          <ol className="m-0 flex max-w-140 list-decimal flex-col gap-1 pl-5 text-body text-text-secondary">
            <li>In the repository on GitHub, open Settings, then Webhooks, then Add webhook.</li>
            <li>Paste the payload URL and the secret, and set the content type to application/json.</li>
            <li>Choose “Let me select individual events”: Pull requests, Pull request reviews and Pushes.</li>
          </ol>
          <h3 className="m-0 pt-2 text-body-medium font-semibold text-text-primary">GitLab</h3>
          <p className="m-0 max-w-140 text-small text-text-secondary">
            For merge requests, add a webhook in the GitLab project or group with this URL and the secret token, for
            push events and merge request events.{' '}
            {made === null && 'The token was shown with the secret; rotate the secret to see a new one.'}
          </p>
          <CopyRow label="GitLab URL" value={integration.gitlabWebhookUrl} copied="GitLab URL copied" />
          <Fold outer="-mt-3" className="pt-3">
            {made !== null ? (
              <div className="flex flex-col gap-1.5">
                <CopyRow label="GitLab secret token" value={made.gitlabToken} copied="GitLab secret token copied" />
                <p className="m-0 text-small text-text-secondary">Copy it now. It is not shown again.</p>
              </div>
            ) : null}
          </Fold>
          <p className="m-0 text-small text-text-secondary">
            {integration.lastDeliveryAt
              ? `Last delivery: ${whenText(integration.lastDeliveryAt)}`
              : 'Nothing received yet.'}{' '}
            <Button variant="text" size="small" onClick={readAgain}>
              Check again
            </Button>
          </p>
          <Toggle
            label="Link commits"
            description="A pushed commit with a magic word and an issue ID, such as “fixes WEB-42”, links to the issue."
            checked={integration.linkCommits}
            aria-disabled={busy || undefined}
            onCheckedChange={(next) => void toggleCommits(next)}
          />
          <div className="flex flex-wrap items-center gap-2">
            <Button
              ref={rotateButton}
              variant="secondary"
              size="small"
              aria-haspopup="dialog"
              onClick={() => setAsking('rotate')}
            >
              Rotate secret
            </Button>
            <Button
              ref={disconnectButton}
              variant="danger-text"
              size="small"
              aria-haspopup="dialog"
              onClick={() => setAsking('disconnect')}
            >
              Disconnect
            </Button>
          </div>
        </div>
      )}
      <ConfirmDialog
        open={asking === 'rotate'}
        onOpenChange={(open) => {
          if (!open) setAsking(null);
        }}
        returnFocus={rotateButton}
        title="Make a new secret?"
        confirmLabel="Make new secret"
        onConfirm={rotate}
      >
        The old secret and GitLab token stop working at once. Deliveries fail until you give GitHub or GitLab the new
        one.
      </ConfirmDialog>
      <ConfirmDialog
        open={asking === 'disconnect'}
        onOpenChange={(open) => {
          if (!open) setAsking(null);
        }}
        returnFocus={disconnectButton}
        tone="danger"
        title="Disconnect GitHub?"
        confirmLabel="Disconnect"
        onConfirm={disconnect}
      >
        Deliveries from GitHub and GitLab are refused from now on. Links already on issues stay.
      </ConfirmDialog>
    </SettingsSection>
  );
}

function CopyRow({ label, value, copied }: { label: string; value: string; copied: string }) {
  return (
    <div className="flex items-end gap-2">
      <Field label={label} className="min-w-0 flex-1">
        <TextInput readOnly value={value} onFocus={(event) => event.currentTarget.select()} />
      </Field>
      <Button
        type="button"
        variant="secondary"
        className={besideField}
        aria-label={`Copy ${label.toLowerCase()}`}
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
  const needsConnection = useNeedsConnectionText();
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
    <SettingsSection title="Branch names" headingId="branch-names-heading">
      <form noValidate onSubmit={submit} aria-label="Branch name format" className="flex flex-col items-start gap-3">
        <Field
          label="Branch name format"
          hint={`Used by “Copy git branch name”. {username}, {key} and {title}; the default is ${DEFAULT_GIT_BRANCH_FORMAT}.`}
          error={problem}
          className="w-full max-w-120"
        >
          <TextInput
            value={value}
            autoComplete="off"
            spellCheck={false}
            onChange={(event) => {
              setTyped(event.target.value);
              setProblem(undefined);
            }}
          />
        </Field>
        {parsed.success && (
          <p className="m-0 text-small text-text-secondary [overflow-wrap:anywhere]">
            Example: <code className="font-mono">{gitBranchName(parsed.data, SAMPLE)}</code>
          </p>
        )}
        <Button type="submit" variant="secondary" size="small" aria-disabled={pending || !online || undefined}>
          {pending ? 'Saving…' : 'Save'}
        </Button>
        <SettingsMessage>{!online && needsConnection}</SettingsMessage>
      </form>
    </SettingsSection>
  );
}

'use client';

import {
  type GithubApp,
  type GithubInstallation,
  type GithubSync,
  type GithubSyncDirection,
  type GithubSyncPause,
  githubLoginSchema,
} from '@thrustq/shared';
import { type FormEvent, type RefObject, useEffect, useRef, useState } from 'react';
import { cx } from '../lib/cx';
import {
  convertGithubApp,
  createGithubSync,
  githubManifest,
  leaveTo,
  readGithubApp,
  readInstallations,
  removeGithubApp,
  removeGithubSync,
  resumeGithubSync,
  takeGithubReturn,
  takeOverGithubApp,
  updateGithubApp,
} from '../lib/git/github-app';
import { useQuery, useTeams } from '../lib/store';
import { selectProjectsOf, selectTeams } from '../lib/store/query';
import { toast } from '../lib/toast';
import { whenText } from '../lib/webhook/webhooks';
import { Fold } from './appear';
import { Button } from './button';
import { Checkbox } from './checkbox';
import { ConfirmDialog } from './confirm-dialog';
import { DropdownSelect } from './dropdown-select';
import { Field } from './field';
import { FoldList } from './fold-list';
import { SegmentedControl } from './segmented-control';
import { arrival, SettingsMessage, SettingsSection, settingsRow } from './settings-section';
import { TextInput } from './text-input';
import { Toggle } from './toggle';

const GUIDE_URL = 'https://github.com/Hagrid862/Thrustq/blob/dev/docs/guides/github-app.md';

const link =
  'rounded-xs text-accent-text underline outline-offset-2 focus-visible:outline-2 focus-visible:outline-accent-focus focus-visible:outline-solid';

const PAUSED: Record<GithubSyncPause, string> = {
  private_project: 'Paused: the project or its team is private now.',
  repository_public: 'Paused: the repository is public now. Resume only if anyone may read what is synced.',
  no_access: 'Paused: the app lost access to the repository.',
};

type State =
  | { status: 'loading' }
  // The server has no GitHub App (`GITHUB_APP` is not on).
  | { status: 'off' }
  | { status: 'failed' }
  | { status: 'ready'; app: GithubApp | null; syncs: GithubSync[] };

/**
 * The GitHub App of the "Integrations" page (docs/guides/github-app.md, no Figma frame: built from `docs/design`):
 * registering the workspace's own app, installing it, and which repositories sync issues with which projects. Owners
 * only, as the page is.
 */
export function GithubAppSection() {
  const [state, setState] = useState<State>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [registering, setRegistering] = useState(false);
  const [adding, setAdding] = useState(false);

  // Back from GitHub. It takes what it read out of the address, so it acts once.
  useEffect(() => {
    const back = takeGithubReturn();
    if (!back) return;
    if (back.installed) setAdding(true);
    if (!back.code) return;
    setRegistering(true);
    // Not stopped when the page is left: the code works once, and GitHub has made the app already.
    void convertGithubApp(back.code).then((answer) => {
      setRegistering(false);
      if (answer.ok) toast('GitHub App registered. Now install it on your repositories.');
      else toast(answer.trouble, { kind: 'rollback' });
      setAttempt((count) => count + 1);
    });
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    readGithubApp(controller.signal).then((answer) => {
      if (controller.signal.aborted) return;
      if (answer.ok) setState({ status: 'ready', app: answer.value.app, syncs: answer.value.syncs });
      else if (answer.gone) setState({ status: 'off' });
      else {
        setState((previous) => (previous.status === 'ready' ? previous : { status: 'failed' }));
        // `attempt` re-runs it, for "Try again" and "Check again".
        if (attempt > 0) toast(answer.trouble, { kind: 'rollback' });
      }
    });
    return () => controller.abort();
  }, [attempt]);

  const readAgain = () => setAttempt((count) => count + 1);

  // Nothing is drawn before the server has said that it has the app: the page must not offer what it can't do.
  if (state.status === 'loading' || state.status === 'off') return null;

  return (
    <SettingsSection
      title="GitHub App"
      headingId="github-app-heading"
      description={
        <>
          Syncs issues both ways, comments on pull requests with a link to their issue, and shows checks and reviews.{' '}
          <a href={GUIDE_URL} target="_blank" rel="noopener noreferrer" className={link}>
            How it works
          </a>
        </>
      }
    >
      {state.status === 'failed' && (
        <p className={cx(arrival, 'm-0 text-small text-text-secondary')}>
          Couldn’t load the GitHub App.{' '}
          <Button variant="text" size="small" onClick={readAgain}>
            Try again
          </Button>
        </p>
      )}
      {state.status === 'ready' && state.app === null && <Register registering={registering} />}
      {state.status === 'ready' && state.app !== null && (
        <Connected
          app={state.app}
          syncs={state.syncs}
          adding={adding}
          onAdding={setAdding}
          onApp={(app) => setState({ status: 'ready', app, syncs: state.syncs })}
          onSyncs={(syncs) => setState({ status: 'ready', app: state.app, syncs })}
          onRemoved={() => {
            setAdding(false);
            setState({ status: 'ready', app: null, syncs: [] });
          }}
          readAgain={readAgain}
        />
      )}
    </SettingsSection>
  );
}

/** Registering the app: the browser posts the manifest to GitHub, which asks for a name and sends the person back. */
function Register({ registering }: { registering: boolean }) {
  const [where, setWhere] = useState<'personal' | 'organization'>('personal');
  const [organization, setOrganization] = useState('');
  const [problem, setProblem] = useState<string>();
  const [busy, setBusy] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy || registering) return;
    const login = githubLoginSchema.safeParse(organization);
    if (where === 'organization' && !login.success) {
      setProblem('Type the organization’s name as it is in its GitHub address.');
      return;
    }
    setBusy(true);
    const answer = await githubManifest(where === 'organization' ? login.data : undefined);
    if (!answer.ok) {
      setBusy(false);
      toast(answer.trouble, { kind: 'rollback' });
      return;
    }
    postToGithub(answer.value.action, answer.value.manifest);
  };

  return (
    <form noValidate onSubmit={submit} className={cx(arrival, 'flex w-full flex-col items-start gap-3')}>
      <p className="m-0 max-w-140 text-small text-text-secondary">
        This server gets an app of its own. GitHub asks you to confirm it, and only its owner can install it.
      </p>
      <SegmentedControl
        label="Who owns the app on GitHub"
        options={[
          { value: 'personal', label: 'My account' },
          { value: 'organization', label: 'An organization' },
        ]}
        value={where}
        onValueChange={(next) => {
          setWhere(next);
          setProblem(undefined);
        }}
      />
      <Fold outer="-mt-3 w-full" className="pt-3">
        {where === 'organization' ? (
          <Field label="Organization" error={problem} className="w-full max-w-120">
            <TextInput
              value={organization}
              autoComplete="off"
              spellCheck={false}
              onChange={(event) => {
                setOrganization(event.target.value);
                setProblem(undefined);
              }}
            />
          </Field>
        ) : null}
      </Fold>
      <Button type="submit" aria-disabled={busy || registering || undefined}>
        {registering ? 'Registering…' : 'Register GitHub App'}
      </Button>
    </form>
  );
}

/** A form of its own, sent to GitHub: the manifest flow takes a POST, and the page leaves with it. */
function postToGithub(action: string, manifest: string): void {
  const form = document.createElement('form');
  form.method = 'post';
  form.action = action;
  const field = document.createElement('input');
  field.type = 'hidden';
  field.name = 'manifest';
  field.value = manifest;
  form.append(field);
  document.body.append(form);
  form.submit();
  form.remove();
}

function Connected({
  app,
  syncs,
  adding,
  onAdding,
  onApp,
  onSyncs,
  onRemoved,
  readAgain,
}: {
  app: GithubApp;
  syncs: GithubSync[];
  adding: boolean;
  onAdding: (adding: boolean) => void;
  onApp: (app: GithubApp) => void;
  onSyncs: (syncs: GithubSync[]) => void;
  onRemoved: () => void;
  readAgain: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState<'remove' | null>(null);
  const removeButton = useRef<HTMLButtonElement>(null);
  const addButton = useRef<HTMLButtonElement>(null);

  const change = async (body: { linkComments?: boolean; linkCommits?: boolean }) => {
    if (busy) return;
    setBusy(true);
    const answer = await updateGithubApp(body);
    setBusy(false);
    if (answer.ok) onApp(answer.value);
    else if (answer.gone) readAgain();
    else toast(answer.trouble, { kind: 'rollback' });
  };

  const takeOver = async () => {
    if (busy) return;
    setBusy(true);
    const answer = await takeOverGithubApp();
    setBusy(false);
    if (answer.ok) onApp(answer.value);
    else toast(answer.trouble, { kind: 'rollback' });
  };

  const remove = async () => {
    const answer = await removeGithubApp();
    if (!answer.ok && !answer.gone) {
      toast(answer.trouble, { kind: 'rollback' });
      throw new Error('remove failed');
    }
    onRemoved();
    toast('GitHub App removed');
  };

  return (
    <div className={cx(arrival, 'flex flex-col gap-3')}>
      <p className="m-0 text-body text-text-primary [overflow-wrap:anywhere]">
        <a href={app.url} target="_blank" rel="noopener noreferrer" className={link}>
          {app.name}
        </a>{' '}
        <span className="text-text-secondary">owned by {app.owner}</span>
      </p>
      <Fold outer="-mt-3" className="pt-3">
        {app.paused ? (
          <div className="flex flex-col items-start gap-2">
            <p role="alert" className="m-0 max-w-140 text-small text-danger-text">
              Nothing is read or written: whoever connected the app is no longer an owner.
            </p>
            <Button variant="secondary" size="small" aria-disabled={busy || undefined} onClick={() => void takeOver()}>
              Take over
            </Button>
          </div>
        ) : null}
      </Fold>
      <Fold outer="-mt-3" className="pt-3">
        {app.unreadable ? (
          <p role="alert" className="m-0 max-w-140 text-small text-danger-text">
            The app’s keys can no longer be read: the server’s secret changed. Remove the app and register it again.
          </p>
        ) : null}
      </Fold>

      <Syncs syncs={syncs} onSyncs={onSyncs} readAgain={readAgain} returnTo={addButton} />
      <div className="flex flex-wrap items-center gap-2">
        <Button
          ref={addButton}
          variant="secondary"
          size="small"
          aria-expanded={adding}
          aria-disabled={app.paused || app.unreadable || undefined}
          onClick={() => {
            if (!app.paused && !app.unreadable) onAdding(!adding);
          }}
        >
          Sync a repository
        </Button>
        <Button variant="text" size="small" onClick={() => leaveTo(app.installUrl)}>
          Install on GitHub
        </Button>
      </div>
      <Fold outer="-mt-3" className="pt-3">
        {adding && !app.paused && !app.unreadable ? (
          <AddSync
            installUrl={app.installUrl}
            onAdded={(sync) => {
              onSyncs([...syncs, sync]);
              onAdding(false);
              addButton.current?.focus();
            }}
            onCancel={() => {
              onAdding(false);
              addButton.current?.focus();
            }}
          />
        ) : null}
      </Fold>

      <Toggle
        label="Comment on pull requests and commits"
        description="One that names an issue gets a comment with a link to it. The title is added only where the repository, project and team allow."
        checked={app.linkComments}
        aria-disabled={busy || undefined}
        onCheckedChange={(next) => void change({ linkComments: next })}
      />
      <Toggle
        label="Link commits"
        description="A pushed commit with a magic word and an issue ID, such as “fixes WEB-42”, links to the issue."
        checked={app.linkCommits}
        aria-disabled={busy || undefined}
        onCheckedChange={(next) => void change({ linkCommits: next })}
      />
      <p className="m-0 text-small text-text-secondary">
        {app.lastDeliveryAt ? `Last delivery: ${whenText(app.lastDeliveryAt)}` : 'Nothing received yet.'}{' '}
        <Button variant="text" size="small" onClick={readAgain}>
          Check again
        </Button>
      </p>
      <div>
        <Button
          ref={removeButton}
          variant="danger-text"
          size="small"
          aria-haspopup="dialog"
          onClick={() => setAsking('remove')}
        >
          Remove app
        </Button>
      </div>
      <ConfirmDialog
        open={asking === 'remove'}
        onOpenChange={(open) => {
          if (!open) setAsking(null);
        }}
        returnFocus={removeButton}
        tone="danger"
        title="Remove the GitHub App?"
        confirmLabel="Remove"
        onConfirm={remove}
      >
        Syncs stop and issues lose their link to GitHub. Issues and comments stay on both sides. The app stays
        registered on GitHub until you delete it there.
      </ConfirmDialog>
    </div>
  );
}

/** Every project the owner can put a sync in, by team and name. */
function useSyncProjects() {
  const teams = useTeams();
  const projects = useQuery('github-sync-projects', (query) =>
    selectTeams(query).flatMap((team) => selectProjectsOf(query, team.id)),
  );
  return projects.map((project) => {
    const team = teams.find((found) => found.id === project.team_id);
    return {
      id: project.id,
      name: `${team?.name ?? ''} · ${project.name}`,
      private: project.access === 'private' || team?.access === 'private',
    };
  });
}

function Syncs({
  syncs,
  onSyncs,
  readAgain,
  returnTo,
}: {
  syncs: GithubSync[];
  onSyncs: (syncs: GithubSync[]) => void;
  readAgain: () => void;
  returnTo: RefObject<HTMLButtonElement | null>;
}) {
  const projects = useSyncProjects();
  const [stopping, setStopping] = useState<GithubSync | null>(null);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);

  const resume = async (sync: GithubSync) => {
    if (busy) return;
    setBusy(true);
    const answer = await resumeGithubSync(sync.id);
    setBusy(false);
    if (answer.ok) onSyncs(syncs.map((each) => (each.id === sync.id ? answer.value : each)));
    else if (answer.gone) readAgain();
    else toast(answer.trouble, { kind: 'rollback' });
  };

  const stop = async () => {
    if (!stopping) return;
    const answer = await removeGithubSync(stopping.id);
    if (!answer.ok && !answer.gone) {
      toast(answer.trouble, { kind: 'rollback' });
      throw new Error('stop failed');
    }
    onSyncs(answer.ok ? answer.value.syncs : syncs.filter((each) => each.id !== stopping.id));
    toast(`Stopped syncing ${stopping.repository}`);
  };

  return (
    <>
      <FoldList items={syncs} keyOf={(sync) => sync.id} aria-label="Synced repositories" className="-mx-2">
        {(sync) => (
          <div className={cx(settingsRow, 'flex-wrap py-1')}>
            <div className="flex min-w-0 flex-1 basis-60 flex-col">
              <span className="text-body text-text-primary [overflow-wrap:anywhere]">{sync.repository}</span>
              <span className="text-small text-text-tertiary">
                {projects.find((project) => project.id === sync.projectId)?.name ?? 'A project that is gone'}
                {' · '}
                {sync.direction === 'two_way' ? 'Both ways' : 'Import only'}
                {sync.repositoryPrivate ? '' : ' · Public repository'}
              </span>
              {sync.paused && <span className="text-small text-danger-text">{PAUSED[sync.paused]}</span>}
              {sync.problem && <span className="text-small text-danger-text">{sync.problem}</span>}
            </div>
            {(sync.paused === 'repository_public' || sync.paused === 'no_access') && (
              <Button
                variant="secondary"
                size="small"
                aria-label={`Resume ${sync.repository}`}
                aria-disabled={busy || undefined}
                onClick={() => void resume(sync)}
              >
                Resume
              </Button>
            )}
            <Button
              variant="danger-text"
              size="small"
              aria-haspopup="dialog"
              aria-label={`Stop syncing ${sync.repository}`}
              onClick={() => {
                setStopping(sync);
                setAsking(true);
              }}
            >
              Stop
            </Button>
          </div>
        )}
      </FoldList>
      <ConfirmDialog
        open={asking}
        onOpenChange={setAsking}
        returnFocus={returnTo}
        tone="danger"
        title={`Stop syncing ${stopping?.repository ?? ''}?`}
        confirmLabel="Stop syncing"
        onConfirm={stop}
      >
        Issues and comments stay on both sides. They are no longer linked, and syncing again does not link them again.
      </ConfirmDialog>
    </>
  );
}

type Found =
  | { status: 'loading' }
  | { status: 'failed'; trouble: string }
  | { status: 'ready'; list: GithubInstallation[] };

function AddSync({
  installUrl,
  onAdded,
  onCancel,
}: {
  installUrl: string;
  onAdded: (sync: GithubSync) => void;
  onCancel: () => void;
}) {
  const projects = useSyncProjects();
  const [found, setFound] = useState<Found>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [repository, setRepository] = useState<string | null>(null);
  const [projectId, setProjectId] = useState<string | null>(null);
  const [direction, setDirection] = useState<GithubSyncDirection>('two_way');
  const [confirmed, setConfirmed] = useState(false);
  const [problem, setProblem] = useState<string>();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    // `attempt` re-runs it.
    void attempt;
    setFound({ status: 'loading' });
    readInstallations(controller.signal).then((answer) => {
      if (controller.signal.aborted) return;
      setFound(
        answer.ok
          ? { status: 'ready', list: answer.value.installations }
          : { status: 'failed', trouble: answer.trouble },
      );
    });
    return () => controller.abort();
  }, [attempt]);

  const repositories =
    found.status === 'ready'
      ? found.list.flatMap((installation) =>
          installation.repositories.map((each) => ({
            ...each,
            key: `${installation.id}:${each.id}`,
            installationId: installation.id,
          })),
        )
      : [];
  const chosen = repositories.find((each) => each.key === repository);
  const project = projects.find((each) => each.id === projectId);
  const chosenDirection: GithubSyncDirection = project?.private ? 'import' : direction;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    if (!chosen) return setProblem('Choose a repository.');
    if (!project) return setProblem('Choose a project.');
    if (!chosen.private && !confirmed) return setProblem('Confirm that the repository is public.');
    setBusy(true);
    const answer = await createGithubSync({
      installationId: chosen.installationId,
      repositoryId: chosen.id,
      projectId: project.id,
      direction: chosenDirection,
      ...(chosen.private ? {} : { publicConfirmed: true }),
    });
    setBusy(false);
    if (!answer.ok) return setProblem(answer.trouble);
    onAdded(answer.value);
    toast(`Syncing ${answer.value.repository}`);
  };

  if (found.status === 'loading') return <p className="m-0 text-small text-text-tertiary">Asking GitHub…</p>;
  if (found.status === 'failed' || repositories.length === 0) {
    return (
      <p className={cx(arrival, 'm-0 max-w-140 text-small text-text-secondary')}>
        {found.status === 'failed' ? found.trouble : 'The app has no repository yet. '}{' '}
        {found.status === 'ready' && (
          <a href={installUrl} className={link}>
            Install it on GitHub
          </a>
        )}{' '}
        <Button variant="text" size="small" onClick={() => setAttempt((count) => count + 1)}>
          Check again
        </Button>
      </p>
    );
  }

  return (
    <form
      noValidate
      onSubmit={submit}
      aria-label="Sync a repository"
      className={cx(arrival, 'flex w-full flex-col items-start gap-3 rounded-md bg-surface-panel p-3')}
    >
      <Field label="Repository" className="w-full max-w-120">
        <DropdownSelect
          value={repository}
          onValueChange={(next) => {
            setRepository(next);
            setConfirmed(false);
            setProblem(undefined);
          }}
          placeholder="Choose a repository"
          searchable={repositories.length > 10}
          options={repositories.map((each) => ({
            value: each.key,
            label: each.private ? each.name : `${each.name} (public)`,
          }))}
        />
      </Field>
      <Field label="Project" className="w-full max-w-120">
        <DropdownSelect
          value={projectId}
          onValueChange={(next) => {
            setProjectId(next);
            setProblem(undefined);
          }}
          placeholder="Choose a project"
          searchable={projects.length > 10}
          options={projects.map((each) => ({ value: each.id, label: each.name }))}
        />
      </Field>
      <SegmentedControl
        label="Direction"
        options={[
          { value: 'two_way', label: 'Both ways', disabled: project?.private },
          { value: 'import', label: 'Import only' },
        ]}
        value={chosenDirection}
        onValueChange={setDirection}
      />
      <p className="m-0 max-w-140 text-small text-text-secondary">
        {project?.private
          ? 'A private project or team only imports: nothing of it is sent to GitHub.'
          : chosenDirection === 'two_way'
            ? 'Issues and comments made from now on, on either side, are copied to the other.'
            : 'Issues and comments made on GitHub from now on are copied here. Nothing is sent to GitHub.'}
      </p>
      <Fold outer="-mt-3 w-full" className="pt-3">
        {chosen && !chosen.private ? (
          <Checkbox
            label="The repository is public"
            description="Anyone may read what is synced to it. Only issues opened by its own people are brought here."
            checked={confirmed}
            onCheckedChange={(next) => {
              setConfirmed(next === true);
              setProblem(undefined);
            }}
          />
        ) : null}
      </Fold>
      <SettingsMessage role="alert" tone="danger">
        {problem}
      </SettingsMessage>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" size="small" aria-disabled={busy || undefined}>
          {busy ? 'Starting…' : 'Start syncing'}
        </Button>
        <Button type="button" variant="text" size="small" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

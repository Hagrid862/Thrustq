'use client';

import { ProgressBar, Spinner } from '@lurtia/lurt';
import type { DataImport, DataImportList, ImportSourceKind, StartDataImport } from '@thrustq/shared';
import Link from 'next/link';
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import {
  cancelImport,
  count,
  createImport,
  errorText,
  type ImportAttempt,
  isOver,
  isRunning,
  listImports,
  readImport,
  SOURCES,
  scanImport,
  startImport,
} from '../lib/import/imports';
import { progressText } from '../lib/import/mapping';
import { routes } from '../lib/routes';
import { useRow, useStoreStatus, useWorkspaceRole } from '../lib/store';
import { useConnectionGuard, useSyncIdentity, useSyncStatus } from '../lib/sync/provider';
import { useNeedsConnectionText } from '../lib/sync/use-needs-connection-text';
import { toast } from '../lib/toast';
import { whenText } from '../lib/webhook/webhooks';
import { Button } from './button';
import { DropdownSelect } from './dropdown-select';
import { Field } from './field';
import { FoldList } from './fold-list';
import { ImportMapping } from './import-mapping';
import { SegmentedControl } from './segmented-control';
import { SettingsPlaceholder } from './settings-page';
import { arrival, SettingsColumn, SettingsMessage, SettingsSection, settingsRow } from './settings-section';
import { ShellContent } from './shell-content';
import { ShellHeader } from './shell-header';
import { ShellNotFound } from './shell-not-found';
import { StepSwap } from './step-swap';
import { TextInput } from './text-input';

const TITLE = 'Import';
const GUIDE_URL = 'https://github.com/Hagrid862/Thrustq/blob/dev/docs/guides/import-in-app.md';
const POLL_MS = 1500;

const link =
  'rounded-xs text-accent-text underline outline-offset-2 focus-visible:outline-2 focus-visible:outline-accent-focus focus-visible:outline-solid';

/**
 * The "Import" page: issues from GitHub and Linear (no Figma frame: built from `docs/design` with the settings tiles).
 * Owners only, as the integrations pages decide it; online only.
 */
export function ImportPage({ workspace }: { workspace: string }) {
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
          <SettingsColumn>
            <Imports workspace={workspace} />
          </SettingsColumn>
        </ShellContent>
      </>
    );
  }
  if (role !== null || sync.hasCopy) return <ShellNotFound />;
  return <SettingsPlaceholder title={TITLE} />;
}

type Loading = 'loading' | 'failed' | 'ready';

function Imports({ workspace }: { workspace: string }) {
  const [loading, setLoading] = useState<Loading>('loading');
  const [attempt, setAttempt] = useState(0);
  const [history, setHistory] = useState<DataImportList['imports']>([]);
  /** The import on screen: the person's own open one, or the one that just ended here. */
  const [current, setCurrent] = useState<DataImport | null>(null);
  /** Back at the pick of a repository or team from the preview. */
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const { online } = useConnectionGuard();
  const needsConnection = useNeedsConnectionText();

  const readHistory = useCallback(async (signal?: AbortSignal) => {
    const answer = await listImports(signal);
    if (!signal?.aborted && answer.ok) setHistory(answer.value.imports);
    return answer;
  }, []);

  // `attempt` re-runs it, for "Try again".
  // biome-ignore lint/correctness/useExhaustiveDependencies: see above
  useEffect(() => {
    const controller = new AbortController();
    setLoading('loading');
    void (async () => {
      const list = await readHistory(controller.signal);
      if (controller.signal.aborted) return;
      if (!list.ok) return setLoading('failed');
      const open = list.value.imports.find((row) => row.mine && !isOver(row.status));
      if (open) {
        const found = await readImport(open.id, controller.signal);
        if (controller.signal.aborted) return;
        if (found.ok) setCurrent(found.value);
      }
      setLoading('ready');
    })();
    return () => controller.abort();
  }, [attempt, readHistory]);

  // While the server reads or imports, the page asks how far it is.
  const running = current && isRunning(current.status) ? current : null;
  useEffect(() => {
    if (!running) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      const answer = await readImport(running.id, controller.signal);
      if (controller.signal.aborted) return;
      // A read that fails is asked again: a new object of the same import starts the next wait.
      setCurrent(answer.ok ? answer.value : answer.gone ? null : { ...running });
      if (answer.ok && !isRunning(answer.value.status)) void readHistory();
    }, POLL_MS);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [running, readHistory]);

  /** One request that moves the import on. */
  const act = async (run: () => Promise<ImportAttempt<DataImport>>): Promise<boolean> => {
    if (busy || !online) return false;
    setBusy(true);
    setProblem(null);
    const answer = await run();
    setBusy(false);
    if (answer.ok) {
      setCurrent(answer.value);
      setPicking(false);
      void readHistory();
      return true;
    }
    setProblem(answer.message);
    // Ended or removed meanwhile: the page shows what there is now.
    if (current) {
      const found = await readImport(current.id);
      if (found.ok) setCurrent(found.value);
      else if (found.gone) setCurrent(null);
    }
    return false;
  };

  const cancel = async (importId: string) => {
    const answer = await cancelImport(importId);
    if (!answer.ok) {
      toast(answer.message, { kind: 'rollback' });
      return;
    }
    // A stopped import that made something shows what; one that had not started leaves no trace on screen.
    if (current?.id === importId) {
      setCurrent(answer.value.status === 'canceled' && !answer.value.report ? null : answer.value);
    }
    setPicking(false);
    setProblem(null);
    void readHistory();
  };

  const startOver = () => {
    setCurrent(null);
    setProblem(null);
    setPicking(false);
  };

  const step = !current ? 'source' : current.status === 'ready' && picking ? 'connected' : current.status;

  const content = () => {
    if (!current) {
      return <Connect busy={busy} error={problem} onConnect={(body) => act(() => createImport(body))} />;
    }
    const source = SOURCES[current.source].name;
    if (step === 'connected') {
      return (
        <Pick
          value={current}
          busy={busy}
          error={problem}
          onPick={(containerId) => void act(() => scanImport(current.id, containerId))}
          onCancel={() => void cancel(current.id)}
        />
      );
    }
    if (current.status === 'scanning' || current.status === 'importing') {
      return <Running value={current} onCancel={() => void cancel(current.id)} />;
    }
    if (current.status === 'ready' && current.preview) {
      return (
        <ImportMapping
          preview={current.preview}
          source={source}
          busy={busy}
          error={problem}
          onStart={(body: StartDataImport) => void act(() => startImport(current.id, body))}
          onBack={() => {
            setProblem(null);
            setPicking(true);
          }}
          onCancel={() => void cancel(current.id)}
        />
      );
    }
    return <Result workspace={workspace} value={current} onAgain={startOver} />;
  };

  return (
    <>
      <SettingsSection
        title="Import issues"
        headingId="import-heading"
        description={
          <>
            Copy issues, comments and labels from GitHub or Linear into a project. Nothing is changed there, and running
            it again only adds what is new.{' '}
            <a href={GUIDE_URL} target="_blank" rel="noopener noreferrer" className={link}>
              How it works
            </a>
          </>
        }
      >
        {loading === 'loading' ? (
          <p className="m-0 text-small text-text-tertiary">Loading…</p>
        ) : loading === 'failed' ? (
          <p className={`${arrival} m-0 text-small text-text-secondary`}>
            Couldn’t load the imports.{' '}
            <Button variant="text" size="small" onClick={() => setAttempt((n) => n + 1)}>
              Try again
            </Button>
          </p>
        ) : (
          <StepSwap step={current ? `${current.id}:${step}` : 'source'}>{content()}</StepSwap>
        )}
        <SettingsMessage>{!online && needsConnection}</SettingsMessage>
      </SettingsSection>
      <History
        // A draft given up before anything was made is not an import.
        imports={history.filter((row) => row.id !== current?.id && (row.status !== 'canceled' || row.report))}
        onStop={cancel}
      />
    </>
  );
}

const sources = [
  { value: 'github', label: 'GitHub' },
  { value: 'linear', label: 'Linear' },
] as const;

function Connect({
  busy,
  error,
  onConnect,
}: {
  busy: boolean;
  error: string | null;
  onConnect: (body: { source: ImportSourceKind; token: string }) => Promise<boolean>;
}) {
  const [source, setSource] = useState<ImportSourceKind>('github');
  const [token, setToken] = useState('');
  const [missing, setMissing] = useState(false);
  const { tokenLabel, tokenHint, name } = SOURCES[source];

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    if (token.trim() === '') return setMissing(true);
    // The token is not kept here once the server has it.
    if (await onConnect({ source, token: token.trim() })) setToken('');
  };

  return (
    <form noValidate onSubmit={submit} aria-label="Connect a source" className="flex flex-col items-start gap-3">
      <SegmentedControl
        label="Source"
        options={sources}
        value={source}
        onValueChange={(value) => {
          setSource(value);
          setToken('');
          setMissing(false);
        }}
      />
      <Field
        label={tokenLabel}
        hint={`${tokenHint} It is kept encrypted and removed when the import ends.`}
        error={missing ? `Paste the ${name} token.` : (error ?? undefined)}
        className="w-full max-w-120"
      >
        <TextInput
          type="password"
          value={token}
          autoComplete="off"
          spellCheck={false}
          onChange={(event) => {
            setToken(event.target.value);
            setMissing(false);
          }}
        />
      </Field>
      <Button type="submit" variant="primary" aria-disabled={busy || undefined}>
        {busy ? 'Connecting…' : 'Connect'}
      </Button>
    </form>
  );
}

function Pick({
  value,
  busy,
  error,
  onPick,
  onCancel,
}: {
  value: DataImport;
  busy: boolean;
  error: string | null;
  onPick: (containerId: string) => void;
  onCancel: () => void;
}) {
  const [picked, setPicked] = useState<string | null>(null);
  const [missing, setMissing] = useState(false);
  const { container, name } = SOURCES[value.source];
  const none = value.containers.length === 0;

  return (
    <div className="flex flex-col items-start gap-3">
      {none ? (
        <p className="m-0 text-small text-text-secondary">
          {value.source === 'github'
            ? 'This token reads no repository with issues.'
            : 'This key reads no team of the Linear workspace.'}
        </p>
      ) : (
        <Field
          label={container}
          error={missing ? `Pick the ${container.toLowerCase()} to import from.` : (error ?? undefined)}
          className="w-full max-w-120"
        >
          <DropdownSelect
            searchable
            placeholder={`Pick a ${container.toLowerCase()}`}
            searchPlaceholder={`Search ${name}…`}
            value={picked}
            options={value.containers.map((entry) => ({ value: entry.id, label: entry.name }))}
            onValueChange={(next) => {
              setPicked(next);
              setMissing(false);
            }}
          />
        </Field>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {!none && (
          <Button
            variant="primary"
            aria-disabled={busy || undefined}
            onClick={() => (picked ? onPick(picked) : setMissing(true))}
          >
            Preview
          </Button>
        )}
        <Button variant="text" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

function Running({ value, onCancel }: { value: DataImport; onCancel: () => void }) {
  const source = SOURCES[value.source].name;
  const { text, value: share } = progressText(value.progress, source);
  const importing = value.status === 'importing';
  return (
    <div className="flex flex-col items-start gap-3" aria-busy="true">
      <p className="m-0 text-body text-text-primary">
        {importing ? 'Importing from' : 'Reading'} {value.container}
      </p>
      {importing && share !== null ? (
        <ProgressBar aria-label="Import progress" aria-valuetext={text} value={share} className="w-full" />
      ) : (
        <Spinner aria-hidden="true" />
      )}
      <p role="status" className="m-0 text-small text-text-secondary">
        {text}
      </p>
      <p className="m-0 text-small text-text-tertiary">
        {importing
          ? 'It goes on when you leave this page. Stopping keeps what is already imported.'
          : 'Nothing is written yet.'}
      </p>
      <Button variant="secondary" size="small" onClick={onCancel}>
        {importing ? 'Stop import' : 'Cancel'}
      </Button>
    </div>
  );
}

function Result({ workspace, value, onAgain }: { workspace: string; value: DataImport; onAgain: () => void }) {
  const project = useRow('project', value.projectId);
  const { report, status } = value;
  const source = SOURCES[value.source].name;
  return (
    <div className="flex flex-col items-start gap-3">
      <p className="m-0 text-body text-text-primary" role="status">
        {status === 'done' && report
          ? `Imported ${count(report.issuesCreated, 'issue')} from ${value.container}.`
          : status === 'canceled'
            ? 'The import was canceled.'
            : `The import failed. ${value.error ? errorText(value.error, value.source) : ''}`}
      </p>
      {report && (
        <ul className="m-0 flex list-none flex-col gap-0.5 p-0 text-small text-text-secondary">
          {status !== 'done' && <li>{count(report.issuesCreated, 'issue')} imported before it ended.</li>}
          <li>{count(report.commentsCreated, 'comment')} imported.</li>
          {report.labelsCreated > 0 && <li>{count(report.labelsCreated, 'label')} created.</li>}
          {report.issuesSkipped > 0 && (
            <li>
              {report.issuesSkipped === 1
                ? '1 issue was already here and left as it is.'
                : `${report.issuesSkipped} issues were already here and left as they are.`}
            </li>
          )}
          {report.unassigned > 0 && (
            <li>{count(report.unassigned, 'issue')} left unassigned: the person can’t see the project.</li>
          )}
          {report.failed > 0 && (
            <li className="text-danger-text">
              {count(report.failed, 'item')} could not be imported:{' '}
              {report.failures.map((failure) => failure.ref).join(', ')}
              {report.failed > report.failures.length && ' and more'}. Run the import again to retry them.
            </li>
          )}
        </ul>
      )}
      {status === 'failed' && (
        <p className="m-0 text-small text-text-secondary">
          The token was removed. Connect {source} again to go on: what is already here is not made twice.
        </p>
      )}
      <div className="flex flex-wrap items-center gap-3">
        {project && (
          <Link href={routes.project(workspace, project.prefix)} className={link}>
            Open {project.name}
          </Link>
        )}
        <Button variant="secondary" size="small" onClick={onAgain}>
          Import more
        </Button>
      </div>
    </div>
  );
}

const STATUS_WORDS: Record<DataImport['status'], string> = {
  connected: 'Not finished',
  scanning: 'Reading',
  ready: 'Waiting for the mapping',
  importing: 'Importing',
  done: 'Done',
  failed: 'Failed',
  canceled: 'Canceled',
};

function History({ imports, onStop }: { imports: DataImportList['imports']; onStop: (id: string) => Promise<void> }) {
  if (imports.length === 0) return null;
  return (
    <SettingsSection title="Earlier imports" headingId="earlier-imports-heading" className={arrival}>
      <FoldList
        aria-labelledby="earlier-imports-heading"
        className="-mx-2 m-0 list-none p-0"
        items={imports}
        keyOf={(row) => row.id}
      >
        {(row) => (
          <div className={`${settingsRow} flex-wrap py-1`}>
            <span className="min-w-0 flex-1 truncate text-body text-text-primary max-sm:basis-full">
              {SOURCES[row.source].name}
              {row.container ? ` · ${row.container}` : ''}
            </span>
            <span className="text-small text-text-secondary">
              {STATUS_WORDS[row.status]}
              {row.report ? ` · ${count(row.report.issuesCreated, 'issue')}` : ''}
            </span>
            <span className="text-small text-text-tertiary">{whenText(row.createdAt)}</span>
            {!isOver(row.status) && (
              <Button variant="danger-text" size="small" onClick={() => void onStop(row.id)}>
                Stop
              </Button>
            )}
          </div>
        )}
      </FoldList>
    </SettingsSection>
  );
}

'use client';

import type { SentryIntegration } from '@thrustq/shared';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { cx } from '../lib/cx';
import { githubTrouble } from '../lib/git/github';
import { disconnectSentry, readSentry, saveSentry } from '../lib/git/sentry';
import { copyWithToast } from '../lib/issue/copy';
import { useQuery, useTeams } from '../lib/store';
import { selectProjectsOf, selectTeams } from '../lib/store/query';
import { toast } from '../lib/toast';
import { whenText } from '../lib/webhook/webhooks';
import { Appear, Fold } from './appear';
import { Button } from './button';
import { ConfirmDialog } from './confirm-dialog';
import { Field } from './field';
import { Select } from './select';
import { arrival, besideField, SettingsSection } from './settings-section';
import { TextInput } from './text-input';

const GUIDE_URL = 'https://github.com/Hagrid862/Thrustq/blob/dev/docs/guides/sentry.md';

type State = { status: 'loading' } | { status: 'failed' } | { status: 'ready'; integration: SentryIntegration | null };

/**
 * The Sentry section of the "Integrations" page (#707): the project alerts make issues in, the webhook URL, and Sentry's
 * client secret, which is typed in and never shown again. Owners only, as the page is.
 */
export function SentryConnection() {
  const [state, setState] = useState<State>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    // `attempt` re-runs it, for "Try again".
    void attempt;
    readSentry(controller.signal).then((answer) => {
      if (controller.signal.aborted) return;
      setState(answer.ok ? { status: 'ready', integration: answer.value.integration } : { status: 'failed' });
    });
    return () => controller.abort();
  }, [attempt]);

  return (
    <SettingsSection
      title="Sentry"
      headingId="sentry-heading"
      description={
        <>
          A Sentry alert makes an issue, once for each Sentry issue.{' '}
          <a
            href={GUIDE_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="rounded-xs text-accent-text underline outline-offset-2 focus-visible:outline-2 focus-visible:outline-accent-focus focus-visible:outline-solid"
          >
            How to set it up
          </a>
        </>
      }
    >
      {state.status === 'loading' && <p className="m-0 text-small text-text-tertiary">Loading…</p>}
      {state.status === 'failed' && (
        <p className={cx(arrival, 'm-0 text-small text-text-secondary')}>
          Couldn’t load the Sentry connection.{' '}
          <Button variant="text" size="small" onClick={() => setAttempt((count) => count + 1)}>
            Try again
          </Button>
        </p>
      )}
      {state.status === 'ready' && (
        <SentryForm
          integration={state.integration}
          onChange={(integration) => setState({ status: 'ready', integration })}
        />
      )}
    </SettingsSection>
  );
}

function SentryForm({
  integration,
  onChange,
}: {
  integration: SentryIntegration | null;
  onChange: (integration: SentryIntegration | null) => void;
}) {
  const teams = useTeams();
  const projects = useQuery('sentry-projects', (query) =>
    selectTeams(query).flatMap((team) => selectProjectsOf(query, team.id)),
  );
  const [chosen, setChosen] = useState<string | null>(null);
  const [secret, setSecret] = useState('');
  const [problem, setProblem] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const disconnectButton = useRef<HTMLButtonElement>(null);
  // The stored project may be archived or gone: the list must not show another one as if it were chosen.
  const lost = integration !== null && !projects.some((project) => project.id === integration.projectId);
  const stored = integration ? (lost ? '' : integration.projectId) : (projects[0]?.id ?? '');
  const projectId = chosen ?? stored;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const clientSecret = secret.trim();
    if (clientSecret && clientSecret.length < 8) {
      setProblem('That is too short to be a client secret.');
      return;
    }
    if (!projectId) {
      setProblem(projects.length === 0 ? 'There is no project to choose.' : 'Choose a project.');
      return;
    }
    setBusy(true);
    const answer = await saveSentry({ projectId, ...(clientSecret && { clientSecret }) });
    setBusy(false);
    if (!answer.ok) {
      setProblem(githubTrouble(answer, 'save the Sentry connection'));
      return;
    }
    setSecret('');
    setChosen(null);
    onChange(answer.value.integration);
    toast(integration ? 'Sentry connection saved' : 'Sentry connected. Give Sentry the webhook URL.');
  };

  const disconnect = async () => {
    const answer = await disconnectSentry();
    if (!answer.ok && !answer.gone) {
      toast(githubTrouble(answer, 'disconnect Sentry'), { kind: 'rollback' });
      throw new Error('disconnect failed');
    }
    onChange(null);
    toast('Sentry disconnected');
  };

  return (
    <form noValidate onSubmit={submit} className={cx(arrival, 'flex w-full flex-col items-start gap-3')}>
      <Fold outer="-mt-3 w-full" className="pt-3">
        {integration?.paused ? (
          <p role="alert" className="m-0 max-w-140 text-small text-danger-text">
            Deliveries from Sentry are refused: the owner who entered the client secret is no longer an owner. Enter a
            new one.
          </p>
        ) : null}
      </Fold>
      <Fold outer="-mt-3 w-full" className="pt-3">
        {integration ? (
          <div className="flex w-full items-end gap-2">
            <Field label="Sentry webhook URL" className="min-w-0 flex-1">
              <TextInput readOnly value={integration.webhookUrl} onFocus={(event) => event.currentTarget.select()} />
            </Field>
            <Button
              type="button"
              variant="secondary"
              className={besideField}
              aria-label="Copy Sentry webhook URL"
              onClick={() => void copyWithToast(integration.webhookUrl, 'Webhook URL copied')}
            >
              Copy
            </Button>
          </div>
        ) : null}
      </Fold>
      <Fold outer="-mt-3 w-full" className="pt-3">
        {lost && chosen === null ? (
          <p role="alert" className="m-0 max-w-140 text-small text-danger-text">
            The project chosen for Sentry is archived or gone, so no issues are made. Choose another one.
          </p>
        ) : null}
      </Fold>
      <Field label="Make issues in" className="w-full max-w-120">
        <ProjectSelect
          options={projects.map((project) => ({
            id: project.id,
            name: `${teams.find((team) => team.id === project.team_id)?.name ?? ''} · ${project.name}`,
          }))}
          value={projectId}
          onChange={setChosen}
        />
      </Field>
      <Field
        label="Client secret"
        hint={
          integration?.hasSecret
            ? 'Stored. Leave empty to keep it.'
            : 'From the internal integration in Sentry. Nothing is accepted without it.'
        }
        error={problem}
        className="w-full max-w-120"
      >
        <TextInput
          type="password"
          value={secret}
          autoComplete="off"
          spellCheck={false}
          onChange={(event) => {
            setSecret(event.target.value);
            setProblem(undefined);
          }}
        />
      </Field>
      <Fold outer="-mt-3 w-full" className="pt-3">
        {integration ? (
          <p className="m-0 text-small text-text-secondary">
            {integration.lastDeliveryAt
              ? `Last delivery from Sentry: ${whenText(integration.lastDeliveryAt)}`
              : 'Nothing received from Sentry yet.'}
          </p>
        ) : null}
      </Fold>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" variant="secondary" size="small" aria-disabled={busy || undefined}>
          {integration ? 'Save Sentry settings' : 'Connect Sentry'}
        </Button>
        <Appear>
          {integration && (
            <span className="motion-fade">
              <Button
                ref={disconnectButton}
                variant="danger-text"
                size="small"
                aria-haspopup="dialog"
                onClick={() => setAsking(true)}
              >
                Disconnect Sentry
              </Button>
            </span>
          )}
        </Appear>
      </div>
      <ConfirmDialog
        open={asking}
        onOpenChange={setAsking}
        returnFocus={disconnectButton}
        tone="danger"
        title="Disconnect Sentry?"
        confirmLabel="Disconnect"
        onConfirm={disconnect}
      >
        Alerts are refused from now on. Issues already made stay.
      </ConfirmDialog>
    </form>
  );
}

function ProjectSelect({
  options,
  value,
  onChange,
}: {
  options: readonly { id: string; name: string }[];
  value: string;
  onChange: (id: string) => void;
}) {
  return (
    <Select value={value} onChange={(event) => onChange(event.target.value)}>
      {value === '' && (
        <option value="" disabled>
          Choose a project
        </option>
      )}
      {options.map((option) => (
        <option key={option.id} value={option.id}>
          {option.name}
        </option>
      ))}
    </Select>
  );
}

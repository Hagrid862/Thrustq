'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import type { ApiData } from '../lib/api/client';
import { ApiRequestError } from '../lib/api/error';
import { checkSession } from '../lib/auth/session-gate';
import { safeReportError } from '../lib/report-error';
import type { createWorkspace } from '../lib/workspace/create-workspace';
import { AuthHeading } from './auth-heading';
import { FirstRunLayout } from './first-run-layout';
import { WorkspaceCreateForm } from './workspace-create-form';

type Props = {
  /** For tests. Asks who is signed in. */
  load?: () => Promise<ApiData<'get', '/api/auth/me'>>;
  /** For tests. A full page load: the new workspace starts with its own local copy. */
  navigate?: (path: string) => void;
  /** For tests. */
  create?: typeof createWorkspace;
};

const replace = (path: string) => window.location.replace(path);

const linkClass =
  'rounded-4 text-small text-accent-text underline outline-offset-2 focus-visible:outline-2 focus-visible:outline-accent-focus focus-visible:outline-solid max-lg:flex max-lg:h-44 max-lg:items-center';

/**
 * `/create-workspace` (#716): the first run's one-field form for someone who is in a workspace and may make another
 * (`canCreateWorkspace`, D17). Anyone else goes to the start page, which decides what they see. Needs a connection.
 */
export function CreateWorkspaceScreen({ load = checkSession, navigate = replace, create }: Props) {
  const [email, setEmail] = useState<string>();
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    load().then(
      ({ user, canCreateWorkspace }) => {
        if (!active) return;
        if (canCreateWorkspace) setEmail(user.email);
        else navigate('/');
      },
      (error: unknown) => {
        if (!active) return;
        const code = error instanceof ApiRequestError ? error.code : undefined;
        // The client is already on the way to sign-in.
        if (code === 'unauthorized') return;
        if (code === undefined) safeReportError(error);
        setFailed(true);
      },
    );
    return () => {
      active = false;
    };
  }, [load, navigate]);

  if (failed) {
    return (
      <main className="flex min-h-dvh items-center justify-center bg-surface-bg p-16">
        <div role="alert" className="flex w-360 max-w-full flex-col items-center gap-16 text-center">
          <h1 className="text-section text-text-primary">Can't reach Thrustq</h1>
          <p className="text-reading text-text-secondary">Creating a workspace needs a connection.</p>
          <Link href="/" className={linkClass}>
            Back to Thrustq
          </Link>
        </div>
      </main>
    );
  }
  if (email === undefined) {
    return (
      <main aria-busy className="flex min-h-dvh items-center justify-center bg-surface-bg">
        <h1 className="sr-only">Thrustq</h1>
      </main>
    );
  }
  return (
    <FirstRunLayout email={email}>
      <div className="flex flex-col gap-24">
        <AuthHeading body="It gets a team of the same name and its Triage project. Its people, issues and settings are separate from your other workspaces.">
          Create a workspace
        </AuthHeading>
        <WorkspaceCreateForm create={create} onCreated={navigate} onInviteOnly={() => navigate('/')} />
        <Link href="/" className={`${linkClass} self-start`}>
          Cancel
        </Link>
      </div>
    </FirstRunLayout>
  );
}

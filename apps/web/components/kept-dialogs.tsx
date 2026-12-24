'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { forgetKeptForm, readKeptForm } from '../lib/kept-forms';
import { routes } from '../lib/routes';
import { useStoreStatus, useTeams } from '../lib/store';
import { useCanEdit, useSyncIdentity, useSyncStatus } from '../lib/sync/provider';
import type { KeptProjectForm } from './create-project-dialog';
import type { KeptTeamForm } from './create-team-dialog';
import {
  LazyCreateProjectDialog,
  LazyCreateTeamDialog,
  loadCreateProjectDialog,
  loadCreateTeamDialog,
} from './lazy-create-dialogs';

type Kept = { kind: 'project'; form: KeptProjectForm } | { kind: 'team'; form: KeptTeamForm };

const isTeamForm = (value: Record<string, unknown>) =>
  typeof value.name === 'string' && typeof value.prefix === 'string' && typeof value.prefixEdited === 'boolean';

const isProjectForm = (value: Record<string, unknown>) =>
  isTeamForm(value) &&
  typeof value.teamId === 'string' &&
  (value.access === 'public' || value.access === 'private') &&
  Array.isArray(value.memberIds);

/**
 * Opens the create project or create team dialog again with what it held when the page loaded again under it
 * (`lib/kept-forms.ts`). The dialogs are opened from several places, which don't come back open, so this one does it.
 * The create issue form is `CreateIssueProvider`'s.
 */
export function KeptDialogs({ workspace }: { workspace: string }) {
  const router = useRouter();
  const identity = useSyncIdentity();
  const canEdit = useCanEdit();
  const { hasCopy } = useSyncStatus();
  const storeStatus = useStoreStatus();
  const hasTeams = useTeams().length > 0;
  const [kept, setKept] = useState<Kept | null>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!identity || !canEdit || !hasCopy || storeStatus !== 'ready' || kept) return;
    const project = hasTeams ? readKeptForm(identity, 'project') : null;
    const team = readKeptForm(identity, 'team');
    let found: Kept;
    if (project && isProjectForm(project)) found = { kind: 'project', form: project as KeptProjectForm };
    else if (team && isTeamForm(team)) found = { kind: 'team', form: team as KeptTeamForm };
    else return;
    const load = found.kind === 'project' ? loadCreateProjectDialog : loadCreateTeamDialog;
    let stopped = false;
    // Forgotten only once its dialog can be drawn and hold it: code that can't be fetched loses nothing.
    const restore = () => {
      load().then(
        () => {
          if (stopped) return;
          forgetKeptForm(identity, found.kind);
          setKept(found);
          setOpen(true);
        },
        () => {},
      );
    };
    window.addEventListener('online', restore);
    restore();
    return () => {
      stopped = true;
      window.removeEventListener('online', restore);
    };
  }, [identity, canEdit, hasCopy, storeStatus, hasTeams, kept]);

  const created = (prefix: string) => router.push(routes.project(workspace, prefix));
  if (kept?.kind === 'project') {
    return (
      <LazyCreateProjectDialog
        open={open}
        onOpenChange={setOpen}
        teamId={kept.form.teamId}
        restored={kept.form}
        onCreated={created}
      />
    );
  }
  if (kept?.kind === 'team') {
    return <LazyCreateTeamDialog open={open} onOpenChange={setOpen} restored={kept.form} onCreated={created} />;
  }
  return null;
}

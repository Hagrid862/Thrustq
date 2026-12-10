import type { Metadata } from 'next';
import { WorkspaceSettings } from '../../../../components/workspace-settings';

export const metadata: Metadata = { title: 'Settings · Thrustq' };

/** Workspace settings: the workspace name, owners only (#224). The page decides from the local copy who may see it. */
export default function WorkspaceSettingsPage() {
  return <WorkspaceSettings />;
}

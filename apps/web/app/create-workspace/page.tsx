import type { Metadata } from 'next';
import { CreateWorkspaceScreen } from '../../components/create-workspace-screen';

export const metadata: Metadata = { title: 'Create a workspace · Thrustq' };

/** Another workspace for someone who has one (#716). Outside the signed-in group: it belongs to no workspace. */
export default function CreateWorkspacePage() {
  return <CreateWorkspaceScreen />;
}

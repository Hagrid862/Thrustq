import type { Metadata } from 'next';
import { TemplatesView } from '../../../../../components/templates-view';

export const metadata: Metadata = { title: 'Templates · Thrustq' };

/** The issue templates and recurring issues of the workspace (#703), read from the local copy. */
export default function TemplatesPage() {
  return <TemplatesView />;
}

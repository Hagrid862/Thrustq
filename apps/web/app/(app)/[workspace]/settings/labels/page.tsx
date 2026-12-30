import type { Metadata } from 'next';
import { LabelsView } from '../../../../../components/labels-view';

export const metadata: Metadata = { title: 'Labels · Thrustq' };

/** The workspace's labels and label groups (#697), read from the local copy. */
export default function LabelsPage() {
  return <LabelsView />;
}

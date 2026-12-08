import type { Metadata } from 'next';
import { ShellPlaceholder } from '../../../../components/shell-placeholder';

export const metadata: Metadata = { title: 'My issues · Thrustq' };

/** My issues, the start page. The list is #110. */
export default function MyIssuesPage() {
  return <ShellPlaceholder title="My issues" />;
}

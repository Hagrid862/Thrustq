import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { EscapeBack } from '../../../../../components/escape-back';
import { ShellPlaceholder } from '../../../../../components/shell-placeholder';
import { isIssueRef } from '../../../../../lib/routes';

export async function generateMetadata({ params }: PageProps<'/[workspace]/issue/[issue]'>): Promise<Metadata> {
  const { issue } = await params;
  return { title: isIssueRef(issue) ? `${issue} · Thrustq` : 'Not found' };
}

/**
 * The issue view (#187), addressed by the issue ID (`WEB-42`) or its UUID. An old ID redirects to the current
 * one there; an issue the person can't see is Not found, the same as one that doesn't exist.
 */
export default async function IssuePage({ params }: PageProps<'/[workspace]/issue/[issue]'>) {
  const { workspace, issue } = await params;
  if (!isIssueRef(issue)) notFound();
  return (
    <>
      <EscapeBack workspace={workspace} />
      <ShellPlaceholder title={issue} />
    </>
  );
}

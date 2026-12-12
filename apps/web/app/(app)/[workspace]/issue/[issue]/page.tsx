import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { EscapeBack } from '../../../../../components/escape-back';
import { IssueView } from '../../../../../components/issue-view';
import { isIssueRef } from '../../../../../lib/routes';

export async function generateMetadata({ params }: PageProps<'/[workspace]/issue/[issue]'>): Promise<Metadata> {
  const { issue } = await params;
  return { title: isIssueRef(issue) ? `${issue} · Thrustq` : 'Not found' };
}

/**
 * The issue view (#187), addressed by the issue ID (`WEB-42`) or its UUID. The page reads the local copy: an issue the
 * person can't see is Not found, the same as one that doesn't exist. Redirecting a UUID to the ID, and an old ID to the
 * current one, is #114.
 */
export default async function IssuePage({ params }: PageProps<'/[workspace]/issue/[issue]'>) {
  const { workspace, issue } = await params;
  if (!isIssueRef(issue)) notFound();
  return (
    <>
      <EscapeBack workspace={workspace} />
      <IssueView workspace={workspace} issueRef={issue} />
    </>
  );
}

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
 * person can't see is Not found, the same as one that doesn't exist. A UUID and an old ID are replaced by the current ID
 * in the browser (#114), from the same copy, so it works offline.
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

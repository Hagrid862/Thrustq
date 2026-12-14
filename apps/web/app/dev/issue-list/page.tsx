import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { IssueListSpecimen } from './specimen';

export const metadata: Metadata = { title: 'Issue list · Thrustq' };

/** The project issue list on generated data, for looking at it and measuring a scroll (#190). Not in production. */
export default async function IssueListPage({ searchParams }: { searchParams: Promise<{ n?: string }> }) {
  if (process.env.NODE_ENV === 'production') notFound();
  const { n } = await searchParams;
  const count = Math.min(5_000, Math.max(0, Number.parseInt(n ?? '1000', 10) || 0));
  return <IssueListSpecimen count={count} />;
}

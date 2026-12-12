import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { BoardSpecimen } from './specimen';

export const metadata: Metadata = { title: 'Board · Thrustq' };

/** The project board on generated data, for looking at it and measuring a scroll (#111). Not in production. */
export default async function BoardPage({ searchParams }: { searchParams: Promise<{ n?: string }> }) {
  if (process.env.NODE_ENV === 'production') notFound();
  const { n } = await searchParams;
  const count = Math.min(5_000, Math.max(0, Number.parseInt(n ?? '1000', 10) || 0));
  return <BoardSpecimen count={count} />;
}

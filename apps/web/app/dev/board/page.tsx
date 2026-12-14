import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { BoardSpecimen } from './specimen';

export const metadata: Metadata = { title: 'Board · Thrustq' };

/** The project board on generated data, for looking at it and measuring a scroll (#111), and for dragging a card (#192). Not in production. */
export default async function BoardPage({ searchParams }: { searchParams: Promise<{ n?: string; refuse?: string }> }) {
  if (process.env.NODE_ENV === 'production') notFound();
  const { n, refuse } = await searchParams;
  const count = Math.min(5_000, Math.max(0, Number.parseInt(n ?? '1000', 10) || 0));
  return <BoardSpecimen count={count} refuse={refuse !== undefined} />;
}

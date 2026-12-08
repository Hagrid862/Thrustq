import { Delayed } from './delayed';
import { SkeletonRow, type SkeletonTitle } from './skeleton-row';

const titles: SkeletonTitle[] = ['long', 'medium', 'short'];

type Props = { rows?: number; className?: string };

/**
 * The placeholder for a list on its **first** load, with no cached data: never for cached data, never a
 * spinner. It is `aria-busy` at once and draws its rows after 150 ms. Swap it for the list when the
 * data arrives. The card around it is the caller's (the content card).
 */
export function SkeletonList({ rows = 8, className }: Props) {
  const keys = Array.from({ length: rows }, (_, index) => `row-${index}`);

  return (
    <div aria-busy="true" className={className}>
      <Delayed>
        {keys.map((key, index) => (
          <SkeletonRow key={key} title={titles[index % titles.length]} />
        ))}
      </Delayed>
    </div>
  );
}

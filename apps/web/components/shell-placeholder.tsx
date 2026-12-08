import type { ReactNode } from 'react';
import { ShellContent } from './shell-content';
import { ShellHeader } from './shell-header';
import { SkeletonList } from './skeleton-list';

type Props = { title: ReactNode };

/**
 * A route that exists before its screen: the header card with the page name and the shared skeleton in the
 * content card. Each page's own issue replaces it (the table in `apps/web/README.md` names them).
 */
export function ShellPlaceholder({ title }: Props) {
  return (
    <>
      <ShellHeader title={title} />
      <ShellContent>
        <SkeletonList />
      </ShellContent>
    </>
  );
}

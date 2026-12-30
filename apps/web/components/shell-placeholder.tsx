import type { ReactNode } from 'react';
import { type ContentWidth, ShellContent } from './shell-content';
import { ShellHeader } from './shell-header';
import { SkeletonList } from './skeleton-list';

type Props = {
  title: ReactNode;
  /** The width of the page that comes, so that nothing jumps. */
  width?: ContentWidth;
};

/**
 * A route that exists before its screen: the header card with the page name and the shared skeleton in the
 * content card. Each page's own issue replaces it (the table in `apps/web/README.md` names them).
 */
export function ShellPlaceholder({ title, width }: Props) {
  return (
    <>
      <ShellHeader title={title} />
      <ShellContent width={width}>
        <SkeletonList />
      </ShellContent>
    </>
  );
}

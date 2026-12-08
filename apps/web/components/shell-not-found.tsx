'use client';

import { useParams } from 'next/navigation';
import { routes } from '../lib/routes';
import { ErrorPage } from './error-page';
import { ShellContent } from './shell-content';
import { ShellHeader } from './shell-header';

/**
 * Not found inside the shell: an empty header card and `error/page` `not-found` in the content card, whose
 * title is the page's `h1`. "Go to My issues" stays in the workspace of the address.
 */
export function ShellNotFound() {
  const params = useParams<{ workspace?: string }>();
  const workspace = params?.workspace;

  return (
    <>
      <ShellHeader />
      <ShellContent className="flex items-center justify-center">
        <ErrorPage kind="not-found" myIssuesHref={workspace ? routes.myIssues(workspace) : undefined} />
      </ShellContent>
    </>
  );
}

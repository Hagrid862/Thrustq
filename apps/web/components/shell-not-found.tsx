'use client';

import { useParams } from 'next/navigation';
import { routes } from '../lib/routes';
import { useDocumentTitle } from '../lib/use-document-title';
import { ErrorPage } from './error-page';
import { ShellContent } from './shell-content';
import { ShellHeader } from './shell-header';

/**
 * Not found inside the shell: an empty header card and `error/page` `not-found` in the content card, whose
 * title is the page's `h1` and the document's title (the route's own title is the address it could not find).
 * "Go to My issues" stays in the workspace of the address.
 */
export function ShellNotFound() {
  const params = useParams<{ workspace?: string }>();
  const workspace = params?.workspace;
  useDocumentTitle('Not found');

  return (
    <>
      <ShellHeader />
      <ShellContent className="flex items-center justify-center">
        <ErrorPage kind="not-found" myIssuesHref={workspace ? routes.myIssues(workspace) : undefined} />
      </ShellContent>
    </>
  );
}

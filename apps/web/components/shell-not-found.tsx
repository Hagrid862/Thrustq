'use client';

import { useParams } from 'next/navigation';
import { routes } from '../lib/routes';
import { useDocumentTitle } from '../lib/use-document-title';
import { ErrorPage } from './error-page';
import { ShellContent } from './shell-content';
import { ShellHeader } from './shell-header';

/**
 * Not found inside the shell: the header card with the sidebar button, its name and, on phones, Search,
 * and `error/page` `not-found` in the content card, whose
 * title is the page's `h1` and the document's title (the route's own title is the address it could not find).
 * "Go to My issues" stays in the workspace of the address.
 */
export function ShellNotFound() {
  const params = useParams<{ workspace?: string }>();
  const workspace = params?.workspace;
  useDocumentTitle('Not found');

  return (
    <>
      {/* The band says where the person is, as on every page; as plain text, so the card's heading stays the one `h1`. */}
      <ShellHeader
        breadcrumb={<span className="truncate text-header-title text-text-secondary">Page not found</span>}
      />
      <ShellContent>
        <ErrorPage
          kind="not-found"
          myIssuesHref={workspace ? routes.myIssues(workspace) : undefined}
          className="min-h-full justify-center"
        />
      </ShellContent>
    </>
  );
}

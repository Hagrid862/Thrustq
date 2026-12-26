'use client';

import { IconArrowLeft } from '@tabler/icons-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { previousPageIsUnder } from '../lib/history';
import { routes } from '../lib/routes';
import { headerCrumb, headerCrumbSlash } from './header-link';
import { Icon } from './icon';

/**
 * Whether the page was opened from the Inbox: the history entry before it is the Inbox, which a reload keeps. Read after
 * the page is on screen, when the router has written its own entry.
 */
export function useOpenedFromInbox(workspace: string): boolean {
  const [fromInbox, setFromInbox] = useState(false);
  useEffect(() => setFromInbox(previousPageIsUnder(routes.inbox(workspace))), [workspace]);
  return fromInbox;
}

/** "← Inbox", the first crumb of an issue opened from a notification: it goes back, so the Inbox keeps its place. */
export function InboxCrumb({ workspace }: { workspace: string }) {
  const router = useRouter();
  return (
    <li className="flex shrink-0 items-baseline">
      <Link
        href={routes.inbox(workspace)}
        className={`${headerCrumb} flex items-baseline gap-6`}
        onClick={(event) => {
          if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
          event.preventDefault();
          router.back();
        }}
      >
        <Icon as={IconArrowLeft} aria-hidden className="self-center" />
        Inbox
      </Link>
      <span aria-hidden className={headerCrumbSlash}>
        /
      </span>
    </li>
  );
}

'use client';

import { useRouter } from 'next/navigation';
import { previousPageIsUnder } from '../lib/history';
import { routes } from '../lib/routes';
import { useEscape } from '../lib/shortcuts/hooks';

type Props = { workspace: string };

/**
 * "Back" on `Esc` (F9), the last step of the `Esc` order: to the page the person came from, so the list
 * keeps its selection, or to My issues when the page was opened directly. Renders nothing.
 */
export function EscapeBack({ workspace }: Props) {
  const router = useRouter();
  useEscape(
    () => {
      if (previousPageIsUnder(routes.workspace(workspace))) router.back();
      else router.push(routes.myIssues(workspace));
    },
    { level: 'back' },
  );
  return null;
}

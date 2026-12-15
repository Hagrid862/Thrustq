import type { Metadata } from 'next';
import { ApiTokensPage } from '../../../../../components/api-tokens-page';

export const metadata: Metadata = { title: 'API tokens · Thrustq' };

/** The person's API tokens (#404), opened from the workspace menu. Any member sees it: the tokens are their own. */
export default function Page() {
  return <ApiTokensPage />;
}

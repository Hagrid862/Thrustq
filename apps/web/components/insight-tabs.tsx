import { dashboardHref } from '../lib/insights/model';
import { routes } from '../lib/routes';
import { PageTabs } from './page-tabs';

/** "Chart | Dashboard" in the header of the Insights pages. */
export function InsightTabs({ workspace, current }: { workspace: string; current: 'chart' | 'dashboard' }) {
  return (
    <PageTabs
      label="Insights pages"
      current={current}
      tabs={[
        { id: 'chart', label: 'Chart', href: routes.insights(workspace) },
        { id: 'dashboard', label: 'Dashboard', href: dashboardHref(workspace) },
      ]}
    />
  );
}

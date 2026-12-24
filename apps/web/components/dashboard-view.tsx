'use client';

import Link from 'next/link';
import { useMemo } from 'react';
import { filterCount, parseFilters } from '../lib/filters/model';
import { restoreLostFocus } from '../lib/focus';
import { type DashboardOwner, removeChart, resetDashboard, useDashboard } from '../lib/insights/dashboard';
import { DIMENSION_NAMES, insightTitle, isSliced, parseInsight } from '../lib/insights/model';
import { useInsight } from '../lib/insights/use-insight';
import { routes } from '../lib/routes';
import { useStoreStatus } from '../lib/store';
import { useSyncIdentity } from '../lib/sync/provider';
import { toast } from '../lib/toast';
import { Button } from './button';
import { headerLink } from './header-link';
import { InsightChart } from './insight-chart';
import { ShellContent } from './shell-content';
import { ShellHeader } from './shell-header';
import { SkeletonList } from './skeleton-list';

/** The headings of the cards. Two charts that differ only in their filters are numbered, so each has its own name. */
function cardTitles(charts: readonly string[]): string[] {
  const seen = new Map<string, number>();
  return charts.map((chart) => {
    const params = new URLSearchParams(chart);
    const name = insightTitle(parseInsight(params));
    const title = filterCount(parseFilters(params)) > 0 ? `${name}, filtered` : name;
    const count = (seen.get(title) ?? 0) + 1;
    seen.set(title, count);
    return count > 1 ? `${title} (${count})` : title;
  });
}

type CardProps = { workspace: string; chart: string; title: string; owner: DashboardOwner };

function Card({ workspace, chart, title, owner }: CardProps) {
  const { config, filters } = useMemo(() => {
    const params = new URLSearchParams(chart);
    return { config: parseInsight(params), filters: parseFilters(params) };
  }, [chart]);
  const result = useInsight(config, filters);

  const remove = () => {
    if (!removeChart(owner, chart)) {
      toast('This browser couldn’t save it.');
      return;
    }
    // The button is gone with its card.
    restoreLostFocus(() => document.querySelector<HTMLElement>('[data-dashboard-open]')?.focus());
  };

  return (
    <section aria-label={title} className="flex min-w-0 flex-col gap-12 rounded-12 border border-border-default p-12">
      <div className="flex items-start gap-8">
        <h2 className="m-0 min-w-0 flex-1 text-body-medium text-text-primary">{title}</h2>
        <Link
          data-dashboard-open
          href={`${routes.insights(workspace)}${chart ? `?${chart}` : ''}`}
          aria-label={`Open ${title}`}
          className={headerLink}
        >
          Open
        </Link>
        <Button variant="text" size="small" aria-label={`Remove ${title} from the dashboard`} onClick={remove}>
          Remove
        </Button>
      </div>
      <InsightChart
        result={result}
        workspace={workspace}
        slice={isSliced(config) ? DIMENSION_NAMES[config.slice] : 'Period'}
        title={title}
      />
    </section>
  );
}

/**
 * The dashboard (#711, docs/product/insights.md), `/{workspace}/insights?view=dashboard`: the charts a person kept, or four to start
 * with, each worked out from the local copy.
 */
export function DashboardView({ workspace }: { workspace: string }) {
  const identity = useSyncIdentity();
  const ready = useStoreStatus() === 'ready';
  const charts = useDashboard(identity);
  const titles = cardTitles(charts ?? []);

  return (
    <>
      <ShellHeader
        title="Dashboard"
        actions={
          <Link href={routes.insights(workspace)} className={headerLink}>
            Insights
          </Link>
        }
      />
      <ShellContent>
        {!ready || !identity || !charts ? (
          <SkeletonList />
        ) : charts.length === 0 ? (
          <div className="flex flex-col items-center gap-12 p-32 text-center">
            <p className="m-0 text-body text-text-secondary">
              No charts here. Add one from Insights, or start again with the usual ones.
            </p>
            <Button onClick={() => resetDashboard(identity)}>Restore the default charts</Button>
          </div>
        ) : (
          <div className="grid gap-12 p-12 lg:grid-cols-2">
            {charts.map((chart, at) => (
              <Card key={chart} workspace={workspace} chart={chart} title={titles[at] as string} owner={identity} />
            ))}
          </div>
        )}
        <p className="m-0 px-12 pb-12 text-small text-text-tertiary">This dashboard is kept in this browser.</p>
      </ShellContent>
    </>
  );
}

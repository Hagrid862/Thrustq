'use client';

import { IconChartBar, IconDots, IconPlus, IconTrash } from '@tabler/icons-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useEffect, useMemo } from 'react';
import { cx } from '../lib/cx';
import { filterCount, parseFilters } from '../lib/filters/model';
import { restoreLostFocus } from '../lib/focus';
import {
  BROWSER_DASHBOARD_NAME,
  type DashboardOwner,
  DEFAULT_CHARTS,
  FIRST_DASHBOARD_NAME,
  forgetLegacyDashboard,
  isDefaultCharts,
  legacyDashboard,
  legacyKey,
  startingCharts,
} from '../lib/insights/dashboard';
import { DIMENSION_NAMES, insightTitle, isSliced, parseInsight } from '../lib/insights/model';
import { useDashboardActions } from '../lib/insights/use-dashboard-actions';
import { useInsight } from '../lib/insights/use-insight';
import { routes } from '../lib/routes';
import { useOwnDashboards, useRow, useSidebarTeams, useStoreStatus, useTeamDashboards, useUser } from '../lib/store';
import { useSyncIdentity } from '../lib/sync/provider';
import { Button } from './button';
import { ChipChoice } from './chip-choice';
import { DashboardMenu } from './dashboard-menu';
import { EmptyBody } from './empty-state';
import { IconButton } from './icon-button';
import { InsightChart } from './insight-chart';
import { InsightsTabs } from './insights-tabs';
import { DropdownMenu } from './menu';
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

type CardProps = { workspace: string; chart: string; title: string; onRemove?: () => void };

function Card({ workspace, chart, title, onRemove }: CardProps) {
  const { config, filters } = useMemo(() => {
    const params = new URLSearchParams(chart);
    return { config: parseInsight(params), filters: parseFilters(params) };
  }, [chart]);
  const result = useInsight(config, filters);

  return (
    <section
      aria-label={title}
      className="flex min-w-0 flex-col gap-12 rounded-12 border border-transparent bg-surface-raised p-16 shadow-card"
    >
      <div className="-mr-4 flex items-center gap-8">
        <h2 className="m-0 min-w-0 flex-1 text-body-medium text-text-primary">
          {/* The heading is the way to the chart on Insights. */}
          <Link
            data-dashboard-open
            href={`${routes.insights(workspace)}${chart ? `?${chart}` : ''}`}
            aria-label={`Open ${title}`}
            className="touch-target relative rounded-4 hover:underline hover:underline-offset-2"
          >
            {title}
          </Link>
        </h2>
        {onRemove && (
          <DropdownMenu
            label={`Actions for ${title}`}
            align="end"
            items={[{ id: 'remove', label: 'Remove from dashboard', icon: IconTrash, onSelect: onRemove }]}
            trigger={<IconButton icon={IconDots} label={`Actions for ${title}`} className="touch-target" />}
          />
        )}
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

/** Keys of the browser's old lists being turned into rows, so one is never made twice. */
const importing = new Set<string>();

/**
 * The list a version before #777 kept in this browser becomes a dashboard of its own, once. The usual charts are not
 * worth a row: every person starts from them.
 */
function useImportedDashboard(
  owner: DashboardOwner | null,
  has: boolean,
  create: ((name: string, charts: readonly string[]) => Promise<string | null>) | null,
) {
  useEffect(() => {
    if (!owner || !create) return;
    const charts = legacyDashboard(owner);
    if (!charts) return;
    if (isDefaultCharts(charts)) {
      forgetLegacyDashboard(owner);
      return;
    }
    const key = legacyKey(owner);
    if (importing.has(key)) return;
    importing.add(key);
    const make = async () => {
      // Read again: another tab may have made it while this one waited for the lock.
      const list = legacyDashboard(owner);
      if (list && (await create(has ? BROWSER_DASHBOARD_NAME : FIRST_DASHBOARD_NAME, list))) {
        forgetLegacyDashboard(owner);
      }
    };
    // Tabs restored together share the list: one at a time.
    const locks = navigator.locks;
    void (locks ? locks.request(key, make) : make()).finally(() => importing.delete(key));
  }, [owner, has, create]);
}

/** The menu is made anew for each dashboard: after its own action, the focus it had goes back to the new button. */
const focusMenu = () =>
  restoreLostFocus(() => document.querySelector<HTMLElement>('[aria-label="Dashboard menu"]')?.focus());

/** The address of one dashboard; the person's first one needs no id. */
function select(id: string | null) {
  const { pathname } = window.location;
  window.history.replaceState(null, '', `${pathname}?view=dashboard${id ? `&d=${id}` : ''}`);
}

/**
 * The dashboards (#711, #777, docs/product/insights.md), `/{workspace}/insights?view=dashboard`: a list of charts, each
 * worked out from the local copy of whoever reads it. A dashboard is the person's own until they share it with a team;
 * `d` in the address says which one is open. A person with none sees "My dashboard" with the usual charts, and it is
 * made when they first change it.
 */
export function DashboardView({ workspace }: { workspace: string }) {
  const identity = useSyncIdentity();
  const userId = identity?.userId;
  const ready = useStoreStatus() === 'ready';
  const own = useOwnDashboards(userId);
  const shared = useTeamDashboards(userId);
  const teams = useSidebarTeams(userId);
  const actions = useDashboardActions();
  const wanted = useSearchParams().get('d');

  const current = own.find((row) => row.id === wanted) ?? shared.find((row) => row.dashboard.id === wanted)?.dashboard;
  const dashboard = current ?? own[0] ?? null;
  const mine = !dashboard || dashboard.user_id === userId;
  // By its id: the person can see the team a dashboard is shared with without being one they can share with.
  const sharedWith = useRow('team', dashboard?.shared_with_team_id ?? '') ?? null;
  const creator = useUser(mine ? undefined : dashboard?.user_id);
  const name = dashboard?.name ?? FIRST_DASHBOARD_NAME;
  const charts = dashboard?.charts ?? (identity ? startingCharts(identity) : DEFAULT_CHARTS);
  const titles = cardTitles(charts);
  const canChange = mine && actions.canEdit;

  useImportedDashboard(ready ? identity : null, own.length > 0, actions.canEdit ? actions.create : null);

  /** The row to change: "My dashboard" is made by its first change. */
  const create = async (title: string, list: readonly string[]) => {
    const id = await actions.create(title, list);
    if (id) select(id);
    return id !== null;
  };

  const remove = async (chart: string) => {
    if (!identity) return;
    const removed = dashboard
      ? await actions.removeChart(dashboard.id, chart)
      : await create(
          FIRST_DASHBOARD_NAME,
          charts.filter((other) => other !== chart),
        );
    if (removed && !dashboard) forgetLegacyDashboard(identity);
    // The button is gone with its card.
    if (removed) restoreLostFocus(() => document.querySelector<HTMLElement>('[data-dashboard-open]')?.focus());
  };

  const restore = async () => {
    if (!dashboard) return;
    for (const chart of DEFAULT_CHARTS) await actions.addChart(dashboard.id, chart);
  };

  /** Shares or renames "My dashboard" before it is a row: it becomes one first. */
  const withRow = async (change: (id: string) => Promise<boolean>) => {
    if (dashboard) return change(dashboard.id);
    const id = await actions.create(name, charts);
    if (!id) return false;
    if (identity) forgetLegacyDashboard(identity);
    select(id);
    focusMenu();
    return change(id);
  };

  const several = own.length + shared.length > (own.length > 0 ? 1 : 0);
  const note = !mine
    ? `Shared with ${sharedWith?.name ?? 'your team'} by ${creator?.name ?? creator?.email ?? 'a teammate'}. Only its creator can change it.`
    : sharedWith
      ? `Shared with ${sharedWith.name}. Each person sees it counted from the issues they can see.`
      : 'Only you can see this dashboard.';

  return (
    <>
      <ShellHeader
        title="Insights"
        pages={<InsightsTabs workspace={workspace} current="dashboard" />}
        actions={
          ready &&
          identity && (
            <DashboardMenu
              key={dashboard?.id ?? ''}
              name={name}
              sharedWith={sharedWith}
              mine={mine}
              saved={dashboard !== null}
              teams={teams}
              disabled={!actions.canEdit}
              onCreate={async (title) => {
                const made = await create(title, []);
                if (made) focusMenu();
                return made;
              }}
              onRename={(title) => withRow((id) => actions.rename(id, title))}
              onSetSharing={(teamId) => withRow((id) => actions.setSharing(id, teamId))}
              onDelete={async () => {
                if (dashboard && (await actions.remove(dashboard.id))) {
                  select(null);
                  focusMenu();
                }
              }}
            />
          )
        }
      />
      {/* A column, so a dashboard without charts centres its empty state in the card. */}
      <ShellContent className="flex flex-col">
        {!ready || !identity ? (
          <SkeletonList />
        ) : (
          <>
            {several && (
              <div className="flex px-16 pt-16">
                <ChipChoice
                  label="Dashboard"
                  value={dashboard?.id ?? ''}
                  onChange={(id) => select(id || null)}
                  groups={[
                    {
                      id: 'own',
                      label: 'Yours',
                      options:
                        own.length === 0 ? [['', FIRST_DASHBOARD_NAME]] : own.map((row) => [row.id, row.name] as const),
                    },
                    {
                      id: 'shared',
                      label: 'Shared with you',
                      options: shared.map(
                        ({ dashboard: row, team }) => [row.id, `${row.name} (${team.name})`] as const,
                      ),
                    },
                  ]}
                />
              </div>
            )}
            {charts.length === 0 ? (
              <EmptyBody
                icon={IconChartBar}
                sentence="No charts here"
                hint={mine ? 'Add one from the Chart tab.' : 'Its owner has not added any.'}
                className="flex-1"
              >
                {canChange && dashboard && (
                  <Button variant="primary" icon={IconPlus} onClick={() => void restore()}>
                    Add the usual charts
                  </Button>
                )}
              </EmptyBody>
            ) : (
              <div className="grid gap-16 p-16 lg:grid-cols-2">
                {charts.map((chart, at) => (
                  <Card
                    key={chart}
                    workspace={workspace}
                    chart={chart}
                    title={titles[at] as string}
                    onRemove={canChange ? () => void remove(chart) : undefined}
                  />
                ))}
              </div>
            )}
            <p className={cx('m-0 px-16 pb-16 text-small text-text-tertiary', charts.length === 0 && 'text-center')}>
              {note}
            </p>
          </>
        )}
      </ShellContent>
    </>
  );
}

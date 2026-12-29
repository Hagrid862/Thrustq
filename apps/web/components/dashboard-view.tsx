'use client';

import { Select as LurtSelect, type SelectOptions } from '@lurtia/lurt';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useEffect, useMemo, useRef } from 'react';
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
import { useListMotion } from '../lib/list/use-list-motion';
import { routes } from '../lib/routes';
import { useOwnDashboards, useRow, useSidebarTeams, useStoreStatus, useTeamDashboards, useUser } from '../lib/store';
import { useSyncIdentity } from '../lib/sync/provider';
import { Appear } from './appear';
import { Button } from './button';
import { DashboardMenu } from './dashboard-menu';
import { Field, useFieldControl } from './field';
import { headerLink } from './header-link';
import { InsightChart } from './insight-chart';
import { InsightTabs } from './insight-tabs';
import { ChartPlaceholder, InsightTile } from './insight-tile';
import { stateArrival } from './list-heading';
import { ShellContent } from './shell-content';
import { ShellHeader } from './shell-header';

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
    <InsightTile
      aria-label={title}
      title={title}
      data-motion-key={chart}
      actions={
        <>
          <Link
            data-dashboard-open
            href={`${routes.insights(workspace)}${chart ? `?${chart}` : ''}`}
            aria-label={`Open ${title}`}
            className={headerLink}
          >
            Open
          </Link>
          <Appear>
            {onRemove && (
              <div className="motion-item [--collapse-gap:--spacing(2)]">
                <div>
                  <Button
                    variant="text"
                    size="small"
                    className="max-md:min-h-11"
                    aria-label={`Remove ${title} from the dashboard`}
                    onClick={onRemove}
                  >
                    Remove
                  </Button>
                </div>
              </div>
            )}
          </Appear>
        </>
      }
    >
      <InsightChart
        result={result}
        workspace={workspace}
        slice={isSliced(config) ? DIMENSION_NAMES[config.slice] : 'Period'}
        title={title}
      />
    </InsightTile>
  );
}

/** The dashboards to pick from: Lurt's `Select`, whose menu is a sheet on a phone. It takes its `Field`'s wiring. */
function DashboardSelect(props: { value: string; options: SelectOptions; onValueChange: (id: string | null) => void }) {
  const field = useFieldControl<{ id?: string; 'aria-describedby'?: string }>({});
  return <LurtSelect size="md" sheetOnPhones popupClassName="min-w-60" {...props} {...field} />;
}

/** The first one before it is a row has no id, and Lurt's options need a value each. */
const UNSAVED = 'first';

/** Tiles side by side while each keeps the width a chart is read at; one alone takes the whole row. */
const tiles = 'relative grid grid-cols-[repeat(auto-fit,minmax(min(26rem,100%),1fr))] items-start gap-2';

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
  const loaded = ready && Boolean(identity);

  const grid = useRef<HTMLDivElement>(null);
  useListMotion(grid, loaded ? charts : null);

  const options: SelectOptions = [
    ...(own.length === 0 ? [{ value: UNSAVED, label: FIRST_DASHBOARD_NAME }] : []),
    { label: 'Yours', options: own.map((row) => ({ value: row.id, label: row.name })) },
    {
      label: 'Shared with you',
      options: shared.map(({ dashboard: row, team }) => ({ value: row.id, label: `${row.name} (${team.name})` })),
    },
  ];

  return (
    <>
      <ShellHeader
        title="Insights"
        pages={<InsightTabs workspace={workspace} current="dashboard" />}
        actions={
          loaded && (
            <DashboardMenu
              key={identity?.userId}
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
      <ShellContent>
        {!loaded ? (
          <div aria-busy="true" className={tiles}>
            <ChartPlaceholder />
            <ChartPlaceholder />
          </div>
        ) : (
          <div className={cx('flex flex-col', stateArrival)}>
            <Appear>
              {several && (
                <div className="motion-fold">
                  <div>
                    <div className="mb-2 flex rounded-lg bg-surface-group-header px-4 py-3 forced-colors:border [&_[data-field-control]]:bg-surface-panel">
                      <Field label="Dashboard" className="w-78 max-md:w-full">
                        <DashboardSelect
                          value={dashboard?.id ?? UNSAVED}
                          options={options}
                          onValueChange={(id) => id !== null && select(id === UNSAVED ? null : id)}
                        />
                      </Field>
                    </div>
                  </div>
                </div>
              )}
            </Appear>
            <div ref={grid} className={tiles}>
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
            {charts.length === 0 && (
              <div className={cx('flex flex-col items-center gap-4 px-6 py-12 text-center', stateArrival)}>
                <p className="m-0 text-reading text-text-secondary">
                  {mine ? 'No charts here. Add one from Insights.' : 'No charts here.'}
                </p>
                {canChange && dashboard && <Button onClick={() => void restore()}>Add the usual charts</Button>}
              </div>
            )}
            <p key={note} className={cx('m-0 px-2 pt-2 text-small text-text-tertiary', stateArrival)}>
              {note}
            </p>
          </div>
        )}
      </ShellContent>
    </>
  );
}

'use client';

import { IconDownload, IconFileTypeCsv, IconPhoto } from '@tabler/icons-react';
import { hasIssueNumber } from '@thrustq/shared';
import { useSearchParams } from 'next/navigation';
import { useCallback } from 'react';
import { cx } from '../lib/cx';
import { writeFilters } from '../lib/filters/model';
import { useFiltersPanel } from '../lib/filters/use-filters-panel';
import { useIssueFilters } from '../lib/filters/use-issue-filters';
import {
  DIMENSION_NAMES,
  DIMENSIONS,
  type Dimension,
  defaultRange,
  hasScatter,
  hasSegment,
  type InsightConfig,
  insightTitle,
  isSliced,
  MEASURE_NAMES,
  MEASURES,
  type Measure,
  parseInsight,
  RANGE_LABELS,
  RANGE_NAMES,
  RANGES,
  WAITING_STATUSES,
  writeInsight,
} from '../lib/insights/model';
import { useDashboardActions } from '../lib/insights/use-dashboard-actions';
import { useInsight, useOverview } from '../lib/insights/use-insight';
import { issueKey } from '../lib/issue/issue-key';
import { safeReportError } from '../lib/report-error';
import { Query, useOwnDashboards, useStore, useStoreStatus } from '../lib/store';
import { useSyncIdentity } from '../lib/sync/provider';
import { toast } from '../lib/toast';
import { Button } from './button';
import { ChipChoice } from './chip-choice';
import { FilterBar } from './filter-bar';
import { FilterToggle } from './filter-toggle';
import { FiltersLayout, FiltersPanel } from './filters-panel';
import { IconButton } from './icon-button';
import { InsightChart } from './insight-chart';
import { InsightTiles, InsightTrends, insightCard, insightDelay } from './insight-overview';
import { InsightsTabs } from './insights-tabs';
import { DropdownMenu } from './menu';
import { ShellContent } from './shell-content';
import { ShellHeader } from './shell-header';
import { SkeletonList } from './skeleton-list';
import { statusNames } from './status-icon';

/** The panel offers the values of every issue the person sees. */
const EVERYTHING = { everything: true } as const;

/** The chart the address names, and a change to it written back without a history entry, as the filters are. */
function useInsightConfig(): [InsightConfig, (change: Partial<InsightConfig>) => void] {
  const config = parseInsight(useSearchParams());
  const update = useCallback((change: Partial<InsightConfig>) => {
    const { pathname, search, hash } = window.location;
    const current = parseInsight(new URLSearchParams(search));
    const next = { ...current, ...change };
    // A range that was the measure's own default follows the measure; a chosen one stays.
    if (change.measure && current.range === defaultRange(current.measure)) next.range = defaultRange(change.measure);
    const text = writeInsight(search, next).toString();
    window.history.replaceState(null, '', `${pathname}${text ? `?${text}` : ''}${hash}`);
  }, []);
  return [config, update];
}

/**
 * Insights (#711, docs/product/insights.md), `/{workspace}/insights`: an overview and one chart to set up, over the
 * issues of the local copy, so it works offline and counts only what the person can see. The measure, slice, segment,
 * range and filters are the address; the overview follows the filters alone.
 */
export function InsightsView({ workspace }: { workspace: string }) {
  const identity = useSyncIdentity();
  const ready = useStoreStatus() === 'ready';
  const [config, update] = useInsightConfig();
  const filterState = useIssueFilters();
  const panel = useFiltersPanel();
  const result = useInsight(config, filterState.filters);
  const overview = useOverview(filterState.filters);
  const title = insightTitle(config);
  const sliced = isSliced(config);
  const sliceName = sliced ? DIMENSION_NAMES[config.slice] : 'Period';
  const store = useStore();

  const save = async (kind: 'csv' | 'png') => {
    if (result.kind === 'loading') return;
    try {
      const { downloadChartCsv, downloadChartPng } = await import('../lib/insights/export');
      if (kind === 'png') await downloadChartPng(result, title);
      else {
        const query = new Query(store);
        downloadChartCsv(result, title, sliceName, (id) => {
          const issue = query.row('issue', id);
          const project = issue && query.row('project', issue.project_id);
          if (!issue || !project) return null;
          // An issue made offline has no number yet: no ID, as in the list export.
          return { key: hasIssueNumber(issue) ? issueKey(project.prefix, issue) : '', title: issue.title };
        });
      }
    } catch (error) {
      safeReportError(error);
      toast('Couldn’t export. Check your connection and try again.');
    }
  };

  const dashboards = useOwnDashboards(identity?.userId);
  const { pin, canEdit } = useDashboardActions();
  const addTo = (dashboard: (typeof dashboards)[number] | null) => {
    if (!identity) return;
    void pin(identity, dashboard, writeFilters(writeInsight('', config), filterState.filters).toString());
  };

  return (
    <FiltersLayout
      find={false}
      panel={
        <FiltersPanel
          state={filterState}
          scope={EVERYTHING}
          matchCount={result.kind === 'loading' ? 0 : result.issues}
          open={panel.open}
          onClose={panel.close}
          onOpen={panel.show}
        />
      }
    >
      <ShellHeader
        title="Insights"
        pages={<InsightsTabs workspace={workspace} current="insights" />}
        actions={
          <FilterToggle
            onClick={panel.toggle}
            count={filterState.count}
            pressed={panel.open}
            active={filterState.active}
          />
        }
      />
      <ShellContent>
        <FilterBar state={filterState} onOpenPanel={panel.show} />
        {!ready ? (
          <SkeletonList />
        ) : (
          <div className="@container">
            <div className="flex flex-col gap-12 p-12 max-md:p-8">
              <InsightTiles overview={overview} />
              <section
                aria-label={title}
                className={cx(insightCard, 'flex flex-col gap-16 p-16')}
                style={insightDelay(2)}
              >
                <div className="flex flex-wrap items-center justify-between gap-8">
                  <h2 className="m-0 text-body-medium text-text-primary">{title}</h2>
                  <div className="flex flex-wrap items-center gap-8">
                    <DropdownMenu
                      label="Export"
                      align="end"
                      items={[
                        { id: 'csv', label: 'Export CSV', icon: IconFileTypeCsv, onSelect: () => void save('csv') },
                        { id: 'png', label: 'Export image', icon: IconPhoto, onSelect: () => void save('png') },
                      ]}
                      trigger={<IconButton icon={IconDownload} label="Export" className="touch-target" />}
                    />
                    {/* Nothing to keep while the chart counts nothing. */}
                    {result.kind !== 'loading' &&
                      result.issues > 0 &&
                      (dashboards.length > 1 ? (
                        <DropdownMenu
                          label="Add to dashboard"
                          align="end"
                          items={dashboards.map((dashboard) => ({
                            id: dashboard.id,
                            label: dashboard.name,
                            onSelect: () => addTo(dashboard),
                          }))}
                          trigger={
                            <Button variant="secondary" aria-disabled={!canEdit || undefined}>
                              Add to dashboard
                            </Button>
                          }
                          disabled={!canEdit}
                        />
                      ) : (
                        <Button
                          variant="secondary"
                          aria-disabled={!canEdit || undefined}
                          onClick={() => canEdit && addTo(dashboards[0] ?? null)}
                        >
                          Add to dashboard
                        </Button>
                      ))}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-8 max-md:gap-y-12">
                  <ChipChoice<Measure>
                    label="Measure"
                    value={config.measure}
                    options={MEASURES.map((measure) => [measure, MEASURE_NAMES[measure]])}
                    onChange={(measure) => update({ measure })}
                  />
                  {config.measure === 'status_time' && (
                    <ChipChoice
                      label="Status"
                      value={config.status}
                      options={WAITING_STATUSES.map((status) => [status, statusNames[status]])}
                      onChange={(status) => update({ status })}
                    />
                  )}
                  {hasScatter(config.measure) && (
                    <ChipChoice
                      label="Chart"
                      value={config.scatter ? 'scatter' : 'bars'}
                      options={[
                        ['bars', 'Bars'],
                        ['scatter', 'Scatter plot'],
                      ]}
                      onChange={(chart) => update({ scatter: chart === 'scatter' })}
                    />
                  )}
                  {sliced && (
                    <ChipChoice
                      label="Slice by"
                      value={config.slice}
                      options={DIMENSIONS.map((dimension) => [dimension, DIMENSION_NAMES[dimension]])}
                      onChange={(slice) => update({ slice })}
                    />
                  )}
                  {hasSegment(config.measure) && (
                    <ChipChoice<Dimension | ''>
                      label="Segment by"
                      value={config.segment ?? ''}
                      options={[
                        ['', 'Nothing'],
                        ...DIMENSIONS.filter((dimension) => !sliced || dimension !== config.slice).map(
                          (dimension) => [dimension, DIMENSION_NAMES[dimension]] as const,
                        ),
                      ]}
                      onChange={(segment) => update({ segment: segment || null })}
                    />
                  )}
                  <ChipChoice
                    label={RANGE_LABELS[config.measure]}
                    value={config.range}
                    options={RANGES.map((range) => [range, RANGE_NAMES[range]])}
                    onChange={(range) => update({ range })}
                  />
                </div>
                {/* Keyed by the chart it names, so a change of measure or slice draws it in anew. */}
                <InsightChart key={title} result={result} workspace={workspace} slice={sliceName} title={title} />
              </section>
              <InsightTrends overview={overview} workspace={workspace} />
            </div>
          </div>
        )}
      </ShellContent>
    </FiltersLayout>
  );
}

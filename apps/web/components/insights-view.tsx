'use client';

import { hasIssueNumber } from '@thrustq/shared';
import { useSearchParams } from 'next/navigation';
import { useCallback } from 'react';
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
import { useInsight } from '../lib/insights/use-insight';
import { issueKey } from '../lib/issue/issue-key';
import { safeReportError } from '../lib/report-error';
import { Query, useOwnDashboards, useStore, useStoreStatus } from '../lib/store';
import { useSyncIdentity } from '../lib/sync/provider';
import { toast } from '../lib/toast';
import { Appear } from './appear';
import { Button } from './button';
import { DropdownSelect, NONE } from './dropdown-select';
import { Field } from './field';
import { FilterBar } from './filter-bar';
import { FilterToggle } from './filter-toggle';
import { FiltersLayout, FiltersPanel } from './filters-panel';
import { InsightChart } from './insight-chart';
import { InsightTabs } from './insight-tabs';
import { ChartPlaceholder, InsightTile } from './insight-tile';
import { DropdownMenu } from './menu';
import { ShellContent } from './shell-content';
import { ShellHeader } from './shell-header';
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

type ChoiceProps<T extends string> = {
  label: string;
  value: T;
  options: readonly (readonly [T, string])[];
  onChange: (value: T) => void;
  /** Whether this measure has the choice. It opens its width as it comes and closes it as it goes. */
  shown?: boolean;
};

function Choice<T extends string>({ label, value, options, onChange, shown = true }: ChoiceProps<T>) {
  return (
    <Appear>
      {shown && (
        <div className="motion-item [--collapse-gap:--spacing(2)]">
          {/* Four fit in a line beside the sidebar of a laptop, for a little less width each. */}
          <div className="w-[clamp(10rem,calc(25cqw-0.375rem),11rem)] max-md:w-[calc(50vw-1.75rem)] max-[22.5rem]:w-[calc(100vw-3rem)]">
            <Field label={label}>
              <DropdownSelect
                value={value}
                options={options.map(([option, name]) => ({ value: option, label: name }))}
                onValueChange={(next) => onChange(next as T)}
              />
            </Field>
          </div>
        </div>
      )}
    </Appear>
  );
}

/**
 * Insights (#711, docs/product/insights.md), `/{workspace}/insights`: one chart over the issues of the local copy, so it
 * works offline and counts only what the person can see. The measure, slice, segment, range and filters are the address.
 */
export function InsightsView({ workspace }: { workspace: string }) {
  const identity = useSyncIdentity();
  const ready = useStoreStatus() === 'ready';
  const [config, update] = useInsightConfig();
  const filterState = useIssueFilters();
  const panel = useFiltersPanel();
  const result = useInsight(config, filterState.filters);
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
        pages={<InsightTabs workspace={workspace} current="chart" />}
        actions={
          <FilterToggle
            onClick={panel.toggle}
            count={filterState.count}
            pressed={panel.open}
            active={panel.open || filterState.active}
          />
        }
      />
      <ShellContent width="page">
        <FilterBar state={filterState} onOpenPanel={panel.show} />
        <div className="flex flex-col gap-2">
          {/* The fields are filled with the card's colour, as on a tile of properties. */}
          <div className="@container flex flex-wrap gap-2 rounded-lg bg-surface-group-header px-4 py-3 forced-colors:border [&_[data-field-control]]:bg-surface-panel">
            <Choice<Measure>
              label="Measure"
              value={config.measure}
              options={MEASURES.map((measure) => [measure, MEASURE_NAMES[measure]])}
              onChange={(measure) => update({ measure })}
            />
            <Choice
              label="Status"
              shown={config.measure === 'status_time'}
              value={config.status}
              options={WAITING_STATUSES.map((status) => [status, statusNames[status]])}
              onChange={(status) => update({ status })}
            />
            <Choice
              label="Chart"
              shown={hasScatter(config.measure)}
              value={config.scatter ? 'scatter' : 'bars'}
              options={[
                ['bars', 'Bars'],
                ['scatter', 'Scatter plot'],
              ]}
              onChange={(chart) => update({ scatter: chart === 'scatter' })}
            />
            <Choice
              label="Slice by"
              shown={sliced}
              value={config.slice}
              options={DIMENSIONS.map((dimension) => [dimension, DIMENSION_NAMES[dimension]])}
              onChange={(slice) => update({ slice })}
            />
            <Choice
              label="Segment by"
              shown={hasSegment(config.measure)}
              value={config.segment ?? NONE}
              options={[
                [NONE, 'Nothing'],
                ...DIMENSIONS.filter((dimension) => !sliced || dimension !== config.slice).map(
                  (dimension) => [dimension, DIMENSION_NAMES[dimension]] as const,
                ),
              ]}
              onChange={(segment) => update({ segment: segment === NONE ? null : (segment as Dimension) })}
            />
            <Choice
              label={RANGE_LABELS[config.measure]}
              value={config.range}
              options={RANGES.map((range) => [range, RANGE_NAMES[range]])}
              onChange={(range) => update({ range })}
            />
          </div>
          <InsightTile
            aria-label={title}
            title={title}
            actions={
              ready && (
                <>
                  <Button variant="text" size="small" onClick={() => void save('csv')}>
                    Export CSV
                  </Button>
                  <Button variant="text" size="small" onClick={() => void save('png')}>
                    Export image
                  </Button>
                  {dashboards.length > 1 ? (
                    <DropdownMenu
                      label="Add to dashboard"
                      align="end"
                      items={dashboards.map((dashboard) => ({
                        id: dashboard.id,
                        label: dashboard.name,
                        onSelect: () => addTo(dashboard),
                      }))}
                      trigger={
                        <Button variant="secondary" size="small" aria-disabled={!canEdit || undefined}>
                          Add to dashboard
                        </Button>
                      }
                      disabled={!canEdit}
                    />
                  ) : (
                    <Button
                      variant="secondary"
                      size="small"
                      aria-disabled={!canEdit || undefined}
                      onClick={() => canEdit && addTo(dashboards[0] ?? null)}
                    >
                      Add to dashboard
                    </Button>
                  )}
                </>
              )
            }
          >
            {ready ? (
              <InsightChart result={result} workspace={workspace} slice={sliceName} title={title} numbers />
            ) : (
              <div aria-busy="true">
                <ChartPlaceholder />
              </div>
            )}
          </InsightTile>
        </div>
      </ShellContent>
    </FiltersLayout>
  );
}

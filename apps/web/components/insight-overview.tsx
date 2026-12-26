'use client';

import { IconArrowDownRight, IconArrowRight, IconArrowUpRight } from '@tabler/icons-react';
import { type CSSProperties, type ReactNode, useCallback, useState } from 'react';
import { cx } from '../lib/cx';
import { shortDate } from '../lib/cycle/cycles';
import { OVERVIEW_WEEKS, type Overview, type OverviewAge } from '../lib/insights/overview-figures';
import { formatDays } from '../lib/insights/select';
import { ChartTip } from './chart-tip';
import { Icon } from './icon';
import { InsightFlowChart } from './insight-flow-chart';
import { InsightSpark } from './insight-spark';
import { LazyInsightIssuesDialog } from './lazy-insight-parts';

/** A card of the Insights page: it rises into place, after the ones before it. */
export const insightCard = 'animate-chart-rise rounded-12 border border-transparent bg-surface-raised shadow-card';
export const insightDelay = (at: number): CSSProperties => ({ animationDelay: `${at * 50}ms` });

type Ready = Extract<Overview, { kind: 'ready' }>;

const BEFORE = `vs ${OVERVIEW_WEEKS} weeks before`;

/** How a figure changed, in words and with an arrow, so it is not told by colour alone. */
function Change({ by, text, good }: { by: number; text: string; good?: boolean }) {
  return (
    <span className={cx('flex items-center gap-4 text-small', good ? 'text-accent-text' : 'text-text-tertiary')}>
      <Icon as={by > 0 ? IconArrowUpRight : by < 0 ? IconArrowDownRight : IconArrowRight} size={12} />
      <span className="min-w-0 truncate">{text}</span>
    </span>
  );
}

const countChange = ({ now, before }: { now: number; before: number }) =>
  now === before ? `Same ${BEFORE.slice(3)}` : `${now > before ? '+' : '−'}${Math.abs(now - before)} ${BEFORE}`;

type TileProps = {
  label: string;
  value: string;
  /** The CSS colour of the figure's wash, a token. */
  wash: string;
  at: number;
  children: ReactNode;
};

function Tile({ label, value, wash, at, children }: TileProps) {
  return (
    <div
      className={cx(insightCard, 'card-wash flex min-w-0 flex-col gap-4 p-12 md:p-16')}
      style={{ ...insightDelay(at), '--wash': `color-mix(in srgb, var(${wash}) 14%, transparent)` } as CSSProperties}
    >
      <dt className="truncate text-small text-text-secondary">{label}</dt>
      <dd className="m-0 flex flex-1 flex-col gap-4">
        <span className="text-heading-1 text-text-primary tabular-nums">{value}</span>
        {children}
      </dd>
    </div>
  );
}

/** The open issues of each status, one bar of their shares. */
function StatusStrip({ statuses, open }: Pick<Ready, 'statuses' | 'open'>) {
  const [over, setOver] = useState(false);
  return (
    <>
      <span className="sr-only">{statuses.map((status) => `${status.name} ${status.count}`).join(', ')}</span>
      <div
        aria-hidden
        className="relative mt-auto flex h-32 items-center"
        onPointerEnter={() => setOver(true)}
        onPointerDown={() => setOver(true)}
        onPointerLeave={() => setOver(false)}
      >
        <span className="flex h-8 w-full origin-left animate-chart-grow-x gap-2 overflow-hidden rounded-full bg-surface-chip">
          {statuses.map((status) => (
            <span
              key={status.key}
              className={cx('h-full forced-color-adjust-none', status.color)}
              style={{ width: `${(status.count / open) * 100}%` }}
            />
          ))}
        </span>
        {over && statuses.length > 0 && (
          <ChartTip
            x={0}
            title="Open by status"
            rows={statuses.map((status) => ({ name: status.name, value: String(status.count), color: status.color }))}
          />
        )}
      </div>
    </>
  );
}

const Placeholder = ({ className }: { className: string }) => (
  <div aria-hidden className={cx('rounded-12 bg-surface-raised shadow-card', className)} />
);

/** The four figures at the top of the page. */
export function InsightTiles({ overview }: { overview: Overview }) {
  if (overview.kind === 'loading') {
    return (
      <div className="grid grid-cols-2 gap-12 @3xl:grid-cols-4">
        {['open', 'completed', 'created', 'cycle'].map((key) => (
          <Placeholder key={key} className="h-132" />
        ))}
      </div>
    );
  }
  if (overview.total === 0) return null;
  const { weeks, today, completed, created, cycle } = overview;
  const week = (at: number) =>
    `${shortDate(weeks[at]?.from ?? today, today)} – ${shortDate(weeks[at]?.to ?? today, today)}`;
  const faster = cycle.now !== null && cycle.before !== null ? cycle.before - cycle.now : null;
  return (
    <dl aria-label="Overview" className="m-0 grid grid-cols-2 gap-12 @3xl:grid-cols-4">
      <Tile label="Open now" value={String(overview.open)} wash="--status-in-progress" at={0}>
        <span className="text-small text-text-tertiary">Not done or canceled</span>
        <StatusStrip statuses={overview.statuses} open={overview.open} />
      </Tile>
      <Tile label={`Completed, ${OVERVIEW_WEEKS} weeks`} value={String(completed.now)} wash="--accent-500" at={1}>
        <Change
          by={completed.now - completed.before}
          text={countChange(completed)}
          good={completed.now > completed.before}
        />
        <InsightSpark
          values={weeks.map((each) => each.completed)}
          read={(at) => ({ title: week(at), value: `${weeks[at]?.completed} completed` })}
          color="text-accent-600"
        />
      </Tile>
      <Tile label={`Created, ${OVERVIEW_WEEKS} weeks`} value={String(created.now)} wash="--label-blue" at={2}>
        <Change by={created.now - created.before} text={countChange(created)} />
        <InsightSpark
          values={weeks.map((each) => each.created)}
          read={(at) => ({ title: week(at), value: `${weeks[at]?.created} created` })}
          color="text-label-blue"
        />
      </Tile>
      <Tile
        label="Median cycle time"
        value={cycle.now === null ? '–' : formatDays(cycle.now)}
        wash="--label-purple"
        at={3}
      >
        {faster === null ? (
          <span className="truncate text-small text-text-tertiary">
            {cycle.now !== null
              ? 'Nothing to compare with'
              : completed.now === 0
                ? 'Nothing finished yet'
                : 'No finished work was started'}
          </span>
        ) : (
          <Change
            by={-faster}
            // Under a tenth of a day is the same time.
            text={
              Math.abs(faster) < 0.1
                ? `Same ${BEFORE.slice(3)}`
                : `${formatDays(Math.abs(faster))} ${faster > 0 ? 'faster' : 'slower'}`
            }
            good={faster >= 0.1}
          />
        )}
        <InsightSpark
          values={weeks.map((each) => each.cycle)}
          read={(at) => {
            const median = weeks[at]?.cycle;
            return { title: week(at), value: median == null ? 'Nothing finished' : `Median ${formatDays(median)}` };
          }}
          color="text-label-purple"
        />
      </Tile>
    </dl>
  );
}

/** How long the open issues have been open, a column an age. A column opens its issues. */
function Ages({ ages, open, onShow }: { ages: OverviewAge[]; open: number; onShow: (age: OverviewAge) => void }) {
  const [over, setOver] = useState<string | null>(null);
  const top = Math.max(1, ...ages.map((age) => age.issues.length));
  return (
    <ul aria-label="Open issues by age" className="m-0 flex min-h-192 flex-1 list-none items-stretch gap-8 p-0 pt-24">
      {ages.map((age, at) => {
        const count = age.issues.length;
        return (
          <li key={age.key} className="relative flex min-w-0 flex-1 flex-col">
            <button
              type="button"
              aria-label={`${count} open ${count === 1 ? 'issue' : 'issues'} aged ${age.words}: show them`}
              aria-disabled={count === 0 || undefined}
              className="flex flex-1 cursor-pointer flex-col items-stretch gap-6 rounded-8 -outline-offset-2 hover:bg-surface-hover aria-disabled:cursor-default"
              onPointerEnter={() => setOver(age.key)}
              onPointerLeave={() => setOver(null)}
              onFocus={() => setOver(age.key)}
              onBlur={() => setOver(null)}
              onClick={() => count > 0 && onShow(age)}
            >
              <span className="flex flex-1 flex-col items-center justify-end gap-4 px-4">
                <span className="text-small-medium text-text-primary tabular-nums">{count}</span>
                <span
                  className="w-full max-w-40 origin-bottom animate-chart-grow-y rounded-t-4 bg-accent-600 forced-color-adjust-none"
                  // The older, the stronger: one hue, so the eye goes to what has waited.
                  style={{
                    height: count > 0 ? `${Math.max(2, (count / top) * 140)}px` : '0px',
                    opacity: 0.4 + at * 0.15,
                    animationDelay: `${at * 40}ms`,
                  }}
                />
              </span>
              <span className="whitespace-nowrap border-border-default border-t pt-4 text-small text-text-tertiary">
                {age.label}
              </span>
            </button>
            {over === age.key && count > 0 && (
              <ChartTip
                x={(at / (ages.length - 1)) * 100}
                title={`Open ${age.words}`}
                note={`${count} of ${open} open · ${Math.round((count / open) * 100)}%`}
                placement="top"
                className="-mt-24"
              />
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** The two charts under the chart of the page: what came in and went out, and how old what is left is. */
export function InsightTrends({ overview, workspace }: { overview: Overview; workspace: string }) {
  // By key, so the list follows a change that arrives while it is open.
  const [behind, setBehind] = useState<string | null>(null);
  const close = useCallback(() => setBehind(null), []);
  if (overview.kind === 'loading') {
    return (
      <div className="grid gap-12 @3xl:grid-cols-3">
        <Placeholder className="h-300 @3xl:col-span-2" />
        <Placeholder className="h-300" />
      </div>
    );
  }
  if (overview.total === 0) return null;
  const { weeks, today, completed, created } = overview;
  const net = completed.now - created.now;
  const age = overview.ages.find((each) => each.key === behind);
  const card = cx(insightCard, 'flex min-w-0 flex-col gap-12 p-16');
  return (
    <div className="grid gap-12 @3xl:grid-cols-3">
      <section aria-label="Created and completed" className={cx(card, '@3xl:col-span-2')} style={insightDelay(4)}>
        <div className="flex flex-wrap items-baseline justify-between gap-x-12 gap-y-4">
          <h2 className="m-0 text-body-medium text-text-primary">Created and completed</h2>
          <p className="m-0 text-small text-text-tertiary">
            {net === 0
              ? `As many completed as created in ${OVERVIEW_WEEKS} weeks`
              : `${Math.abs(net)} more ${net > 0 ? 'completed than created' : 'created than completed'} in ${OVERVIEW_WEEKS} weeks`}
          </p>
        </div>
        {completed.now + created.now === 0 ? (
          <p className="m-0 flex min-h-192 flex-1 items-center justify-center text-center text-small text-text-tertiary">
            Nothing was created or completed in the last {OVERVIEW_WEEKS} weeks.
          </p>
        ) : (
          <InsightFlowChart weeks={weeks} today={today} />
        )}
      </section>
      <section aria-label="Age of open issues" className={card} style={insightDelay(5)}>
        <h2 className="m-0 text-body-medium text-text-primary">Age of open issues</h2>
        {overview.open === 0 ? (
          <p className="m-0 flex min-h-192 flex-1 items-center justify-center text-center text-small text-text-tertiary">
            Nothing is open. Every issue is done or canceled.
          </p>
        ) : (
          <Ages ages={overview.ages} open={overview.open} onShow={(each) => setBehind(each.key)} />
        )}
      </section>
      {age && (
        <LazyInsightIssuesDialog
          workspace={workspace}
          heading={`Open ${age.words}`}
          unit="days"
          issues={age.issues}
          onClose={close}
        />
      )}
    </div>
  );
}

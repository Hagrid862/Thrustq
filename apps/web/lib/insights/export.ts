/**
 * A chart of the Insights page as a file (#777, docs/product/insights.md): the numbers as CSV and the drawing as a PNG,
 * both made on the device from the result on screen. Loaded when a file is asked for.
 */

import { toCsv } from '../csv/csv';
import { downloadCsv } from '../csv/export-issues';
import { shortDate } from '../cycle/cycles';
import { type BarsResult, formatDays, formatValue, type InsightResult, PLAIN_COLOR, partsOf } from './select';

export type ChartResult = Exclude<InsightResult, { kind: 'loading' }>;
export type IssueName = (id: string) => { key: string; title: string } | null;

/** `cycle-time-by-assignee-2026-12-24.csv`: the chart's title and the day here. */
export function chartFilename(title: string, extension: 'csv' | 'png', now = new Date()): string {
  const slug = title
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  const day = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((part) => String(part).padStart(2, '0'));
  return `${slug || 'chart'}-${day.join('-')}.${extension}`;
}

/** A number of days as a spreadsheet reads it, to the hundredth. */
const days = (value: number) => String(Math.round(value * 100) / 100);

/** The numbers of a chart, one line per bar, column, day or dot. */
export function insightCsv(result: ChartResult, slice: string, issueName: IssueName): string {
  if (result.kind === 'burnup') {
    return toCsv([
      ['Day', 'Scope', 'Started', 'Completed'],
      ...result.days.map((day) => [day.date, String(day.scope), String(day.started), String(day.completed)]),
    ]);
  }
  if (result.kind === 'scatter') {
    return toCsv([
      ['Issue', 'Title', 'Date', 'Days', 'Segment'],
      ...result.points.map((point) => {
        const name = issueName(point.id);
        return [name?.key ?? '', name?.title ?? '', point.date, days(point.value), point.segmentNames.join(', ')];
      }),
    ]);
  }
  const { rows, segments, unit } = result;
  const value = unit === 'days' ? 'Median (days)' : unit === 'points' ? 'Points' : null;
  const number = (each: number) => (unit === 'days' ? days(each) : String(each));
  return toCsv([
    [slice, 'Issues', ...(value ? [value] : []), ...segments.map((segment) => segment.name)],
    ...rows.map((row) => [
      row.name,
      String(row.issues),
      ...(value ? [number(row.value)] : []),
      ...segments.map(({ key }) => {
        const cell = row.cells.find((each) => each.key === key);
        return cell ? number(cell.value) : unit === 'days' ? '' : '0';
      }),
    ]),
  ]);
}

const WIDTH = 960;
const PAD = 24;
const INNER = WIDTH - PAD * 2;

/** Names and titles are anybody's text: nothing of them may read as markup, and control characters are not XML. */
const escapeXml = (text: string) =>
  text
    // biome-ignore lint/suspicious/noControlCharactersInRegex: the characters XML 1.0 refuses
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

/** By characters, not UTF-16 units: half an emoji is not text, and `encodeURIComponent` throws on it. */
const clip = (text: string, length: number) => {
  const characters = Array.from(text);
  return characters.length > length ? `${characters.slice(0, length - 1).join('')}…` : text;
};

/** The colour a background class stands for in the theme on screen. */
export type ColorOf = (className: string) => string;

type Pen = {
  color: ColorOf;
  text: (x: number, y: number, value: string, options?: { muted?: boolean; end?: boolean; size?: number }) => string;
  box: (x: number, y: number, width: number, height: number, className: string) => string;
  line: (x1: number, y1: number, x2: number, y2: number, className: string, dashed?: boolean) => string;
};

function pen(color: ColorOf): Pen {
  return {
    color,
    text: (x, y, value, { muted = false, end = false, size = 13 } = {}) =>
      `<text x="${x}" y="${y}" font-size="${size}" fill="${color(muted ? 'bg-text-tertiary' : 'bg-text-primary')}"${
        end ? ' text-anchor="end"' : ''
      }>${escapeXml(value)}</text>`,
    box: (x, y, width, height, className) =>
      `<rect x="${x}" y="${y}" width="${Math.max(0, width)}" height="${Math.max(0, height)}" rx="2" fill="${color(className)}"/>`,
    line: (x1, y1, x2, y2, className, dashed = false) =>
      `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${color(className)}"${dashed ? ' stroke-dasharray="4 4"' : ''}/>`,
  };
}

type Part = { svg: string; height: number };

function legend(draw: Pen, series: readonly { name: string; color: string }[], top: number): Part {
  let x = PAD;
  let y = top;
  const svg = series.map((each) => {
    const name = clip(each.name, 40);
    const width = 28 + name.length * 7;
    if (x + width > WIDTH - PAD && x > PAD) {
      x = PAD;
      y += 20;
    }
    const item = draw.box(x, y + 4, 10, 10, each.color) + draw.text(x + 16, y + 13, name);
    x += width;
    return item;
  });
  return { svg: svg.join(''), height: series.length > 0 ? y - top + 28 : 0 };
}

function bars(draw: Pen, result: BarsResult, top: number): Part {
  const { rows, series, unit } = result;
  const grouped = unit === 'days' && rows.some((row) => row.cells.length > 0);
  const longest = Math.max(
    Number.MIN_VALUE,
    ...rows.map((row) => (grouped ? Math.max(row.value, ...row.cells.map((cell) => cell.value)) : row.value)),
  );
  const start = PAD + 220;
  const room = INNER - 220 - 90;
  let y = top;
  let svg = '';
  const bar = (name: string, value: number, parts: readonly { color: string; size: number }[], indent = 0) => {
    svg += draw.text(PAD + indent, y + 12, clip(name, indent ? 28 : 30), { muted: indent > 0 });
    let x = start;
    for (const part of parts) {
      const width = (part.size / longest) * room;
      svg += draw.box(x, y + 2, width - 1, 12, part.color);
      x += width;
    }
    svg += draw.text(WIDTH - PAD, y + 12, formatValue(value, unit), { end: true });
    y += 22;
  };
  for (const row of rows) {
    bar(row.name, row.value, grouped ? [{ color: PLAIN_COLOR, size: row.value }] : partsOf(row, series));
    if (!grouped) continue;
    for (const cell of row.cells) bar(cell.name, cell.value, [{ color: 'bg-label-purple', size: cell.value }], 16);
  }
  return { svg, height: y - top };
}

function columns(draw: Pen, result: BarsResult, top: number): Part {
  const { rows, series, unit } = result;
  const height = 240;
  const most = Math.max(1, ...rows.map((row) => row.value));
  const step = (INNER - 32) / Math.max(1, rows.length);
  let svg =
    draw.text(PAD, top + 12, String(most), { muted: true }) + draw.text(PAD, top + height, '0', { muted: true });
  svg += draw.line(PAD + 32, top + height, WIDTH - PAD, top + height, 'bg-border-default');
  rows.forEach((row, at) => {
    let y = top + height;
    for (const part of partsOf(row, series)) {
      const tall = (part.size / most) * height;
      y -= tall;
      svg += draw.box(PAD + 32 + at * step + 1, y, step - 2, tall - 1, part.color);
    }
  });
  const ticks = [...new Set([0, Math.floor((rows.length - 1) / 2), rows.length - 1])];
  for (const at of ticks) {
    const row = rows[at];
    if (!row) continue;
    const last = at === rows.length - 1 && at > 0;
    svg += draw.text(PAD + 32 + (last ? (at + 1) * step : at * step), top + height + 18, `${row.name}`, {
      muted: true,
      end: last,
    });
  }
  svg += draw.text(PAD, top + height + 38, unit === 'points' ? 'Points' : 'Issues', { muted: true });
  return { svg, height: height + 48 };
}

/** The axes of a chart over days: what `0` and `most` are, and the first and last day. */
function axes(draw: Pen, top: number, height: number, most: string, from: string, to: string): string {
  return (
    draw.text(PAD, top + 12, most, { muted: true }) +
    draw.text(PAD, top + height, '0', { muted: true }) +
    draw.line(PAD + 64, top + height, WIDTH - PAD, top + height, 'bg-border-default') +
    draw.text(PAD + 64, top + height + 18, shortDate(from, to), { muted: true }) +
    draw.text(WIDTH - PAD, top + height + 18, shortDate(to, to), { muted: true, end: true })
  );
}

function burnup(draw: Pen, result: Extract<ChartResult, { kind: 'burnup' }>, top: number): Part {
  const height = 240;
  const first = result.days[0];
  if (!first) return { svg: '', height: 0 };
  const most = Math.max(1, ...result.days.map((day) => day.scope));
  const span = Math.max(1, result.days.length - 1);
  const x = (at: number) => PAD + 64 + (at / span) * (INNER - 64);
  const series = [
    { key: 'scope', name: 'Scope', color: 'bg-text-tertiary' },
    { key: 'started', name: 'Started', color: 'bg-status-in-progress' },
    { key: 'completed', name: 'Completed', color: 'bg-status-done' },
  ] as const;
  const list = result.days.length === 1 ? [first, first] : result.days;
  const lines = series.map((each) => {
    const points = list.map((day, at) => `${x(at)},${top + height - (day[each.key] / most) * height}`).join(' ');
    return `<polyline points="${points}" fill="none" stroke="${draw.color(each.color)}" stroke-width="2"/>`;
  });
  const names = legend(draw, series, top + height + 28);
  return {
    svg: axes(draw, top, height, String(most), first.date, result.today) + lines.join('') + names.svg,
    height: height + 28 + names.height,
  };
}

function scatter(draw: Pen, result: Extract<ChartResult, { kind: 'scatter' }>, top: number): Part {
  const height = 280;
  const most = Math.max(Number.MIN_VALUE, result.stats.p75, ...result.drawn.map((point) => point.value));
  const start = Date.parse(result.from);
  const span = Math.max(1, Date.parse(result.to) - start);
  const x = (date: string) => PAD + 64 + (Math.max(0, Date.parse(date) - start) / span) * (INNER - 64);
  const y = (value: number) => top + height - (value / most) * height;
  let svg = axes(draw, top, height, formatDays(most), result.from, result.to);
  for (const value of [result.stats.median, result.stats.p75]) {
    svg += draw.line(PAD + 64, y(value), WIDTH - PAD, y(value), 'bg-border-strong', true);
  }
  for (const point of result.drawn) {
    svg += `<circle cx="${x(point.date)}" cy="${y(point.value)}" r="3" fill="${draw.color(point.color)}"/>`;
  }
  return { svg, height: height + 28 };
}

/** The chart as a picture: its title, its legend and the drawing, on the panel's colour. */
export function chartSvg(
  result: ChartResult,
  title: string,
  color: ColorOf,
): { svg: string; width: number; height: number } {
  const draw = pen(color);
  let top = PAD + 28;
  let body = draw.text(PAD, PAD + 14, title, { size: 16 });
  if (result.kind !== 'burnup') {
    const names = legend(draw, result.series, top);
    body += names.svg;
    top += names.height;
  }
  const part =
    result.kind === 'burnup'
      ? burnup(draw, result, top)
      : result.kind === 'scatter'
        ? scatter(draw, result, top)
        : result.kind === 'columns'
          ? columns(draw, result, top)
          : bars(draw, result, top);
  const height = top + part.height + PAD;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${height}" viewBox="0 0 ${WIDTH} ${height}" font-family="system-ui, sans-serif"><rect width="${WIDTH}" height="${height}" fill="${color('bg-surface-panel')}"/>${body}${part.svg}</svg>`;
  return { svg, width: WIDTH, height };
}

/** Reads the theme's colours off an element, each once. */
function themeColors(): ColorOf {
  const known = new Map<string, string>();
  return (className) => {
    let value = known.get(className);
    if (value === undefined) {
      const probe = document.createElement('span');
      probe.className = className;
      document.body.append(probe);
      value = getComputedStyle(probe).backgroundColor || 'gray';
      probe.remove();
      known.set(className, value);
    }
    return value;
  };
}

export function downloadChartCsv(result: ChartResult, title: string, slice: string, issueName: IssueName): void {
  downloadCsv(chartFilename(title, 'csv'), insightCsv(result, slice, issueName));
}

/** Draws the chart twice its size, so it stays sharp, and saves it as a PNG. */
export async function downloadChartPng(result: ChartResult, title: string): Promise<void> {
  const { svg, width, height } = chartSvg(result, title, themeColors());
  const image = new Image();
  // `data:`, not `blob:`: the Content-Security-Policy lets a picture come from there.
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await image.decode();
  // Past this a browser refuses the canvas: a long chart is drawn smaller.
  const scale = Math.min(2, 16_000 / height);
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  const context = canvas.getContext('2d');
  if (!context) throw new Error('No canvas');
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('The picture could not be made');
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = chartFilename(title, 'png');
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

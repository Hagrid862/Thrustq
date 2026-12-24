import { ISSUE_TITLE_MAX_LENGTH } from '@thrustq/shared';
import { z } from 'zod';

// What is read of a Sentry delivery: an issue alert (`event_alert`) or a new issue (`issue`, `created`). Everything in
// it is text of whoever caused the error, so none of it is read as Markdown: it goes into a code block.

const text = z.string().transform((value) => value.replaceAll('\u0000', ''));

/** An http(s) address in its parsed form, which holds no space, `<` or `>`; anything else is left out. */
const webUrl = z
  .string()
  .nullish()
  .transform((value) => {
    const url = value && value.length <= 2000 ? URL.parse(value) : null;
    return url && (url.protocol === 'https:' || url.protocol === 'http:') ? url.href : null;
  });

const sentryId = z.union([z.string(), z.number()]).transform(String).pipe(z.string().min(1).max(100));

const detail = {
  title: text.nullish(),
  culprit: text.nullish(),
  level: text.nullish(),
  web_url: webUrl,
};

const alert = z.object({
  action: z.literal('triggered'),
  data: z.object({
    event: z.object({ ...detail, issue_id: sentryId }),
    triggered_rule: text.nullish(),
  }),
});

const created = z.object({
  action: z.literal('created'),
  data: z.object({ issue: z.object({ ...detail, id: sentryId, permalink: webUrl }) }),
});

export interface SentryProblem {
  /** Sentry's id of its issue: one Thrustq issue is made for it, however often it alerts. */
  readonly externalId: string;
  readonly title: string;
  readonly description: string;
}

const oneLine = (value: string | null | undefined, max: number) =>
  [...(value ?? '').replace(/\s+/g, ' ').trim()].slice(0, max).join('');

function problem(
  externalId: string,
  values: { title?: string | null; culprit?: string | null; level?: string | null; rule?: string | null },
  url: string | null,
): SentryProblem {
  const facts = (
    [
      ['Level', values.level],
      ['Where', values.culprit],
      ['Alert rule', values.rule],
    ] as const
  ).flatMap(([name, value]) => {
    // Without backticks nothing can close the block it is in.
    const line = oneLine(value, 500).replaceAll('`', "'");
    return line ? [`${name}: ${line}`] : [];
  });
  const source = url ? `Created from Sentry: <${url}>` : 'Created from Sentry.';
  return {
    externalId,
    title: oneLine(values.title, ISSUE_TITLE_MAX_LENGTH).trim() || 'Sentry error',
    description: facts.length === 0 ? source : `${source}\n\n\`\`\`\n${facts.join('\n')}\n\`\`\``,
  };
}

/** The problem a delivery reports, or null for one that reports none (another resource or action, or unreadable). */
export function readSentry(resource: string | undefined, payload: unknown): SentryProblem | null {
  if (resource === 'event_alert') {
    const parsed = alert.safeParse(payload);
    if (!parsed.success) return null;
    const { event, triggered_rule: rule } = parsed.data.data;
    return problem(event.issue_id, { ...event, rule }, event.web_url);
  }
  if (resource === 'issue') {
    const parsed = created.safeParse(payload);
    if (!parsed.success) return null;
    const { issue } = parsed.data.data;
    return problem(issue.id, issue, issue.web_url ?? issue.permalink);
  }
  return null;
}

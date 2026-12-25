import { escapeHtml, font } from './email-html.js';
import type { MailMessage } from './mail-transport.js';

/** One notification of the digest: the issue, what happened and where to open it. No comment text, ever. */
export interface DigestItem {
  /** `WEB-42`, or `Initiative` or `Document` for a notification about one (#810). */
  issueKey: string;
  title: string;
  /** What happened, as a short sentence with the actor: "Ada commented", "Ada moved it to In Review". */
  what: string;
  /** Absolute http(s) URL of the issue. */
  link: string;
}

/** A link that turns one kind of email off, with the words that name it ("Mentions"). */
export interface DigestUnsubscribeLink {
  label: string;
  /** Absolute http(s) URL of the unsubscribe page. It carries the signed token in its fragment. */
  link: string;
}

/** The notifications of one workspace. A person in several workspaces gets one email with one group each. */
export interface DigestGroup {
  workspaceName: string;
  /** Absolute http(s) URL of the workspace's Inbox. */
  inboxLink: string;
  items: DigestItem[];
  /** One link per type present in the group: the switch of that type, in this workspace. */
  unsubscribe: DigestUnsubscribeLink[];
}

export interface DigestEmailContent {
  groups: DigestGroup[];
  /** The unsubscribe page for every type in every workspace (the same token as the header's). */
  unsubscribeAllLink: string;
  /** The URL of the `List-Unsubscribe` header: a mail provider POSTs `List-Unsubscribe=One-Click` to it (RFC 8058). */
  unsubscribePostUrl: string;
}

/** A line break in a name or a title would add a line to the plain text, and to the subject, which must be one line. */
const oneLine = (value: string) => value.replace(/\s+/g, ' ').trim();

const SUBJECT_TITLE_MAX = 80;

// Errors name the field, never its value: the links carry signed tokens.
function href(value: string, field: string): string {
  const url = URL.parse(value);
  if (url?.protocol !== 'https:' && url?.protocol !== 'http:') throw new Error(`The ${field} must be an http(s) URL`);
  return url.href;
}

function check(content: DigestEmailContent) {
  const groups = content.groups.filter((group) => group.items.length > 0);
  if (groups.length === 0) throw new Error('A digest needs at least one notification');
  return {
    groups: groups.map((group) => ({
      workspaceName: oneLine(group.workspaceName),
      inboxLink: href(group.inboxLink, 'Inbox link'),
      items: group.items.map((item) => ({
        issueKey: oneLine(item.issueKey),
        title: oneLine(item.title),
        what: oneLine(item.what),
        link: href(item.link, 'issue link'),
      })),
      unsubscribe: group.unsubscribe.map((entry) => ({
        label: oneLine(entry.label),
        link: href(entry.link, 'unsubscribe link'),
      })),
    })),
    unsubscribeAllLink: href(content.unsubscribeAllLink, 'unsubscribe link'),
    unsubscribePostUrl: href(content.unsubscribePostUrl, 'unsubscribe URL'),
  };
}

const reason = 'You get this email because these notifications were still unread after 15 minutes.';

/**
 * The email digest of notifications (P11): what is still unread, by workspace, with a link to each issue and one-click
 * unsubscribe links, in plain text and HTML. It carries the `List-Unsubscribe` and `List-Unsubscribe-Post` headers of
 * RFC 8058, so a mail client can offer an Unsubscribe button that works without opening anything. Like the invitation
 * email it loads nothing from elsewhere and has colours for dark mail clients.
 */
export function digestEmail(content: DigestEmailContent): Pick<MailMessage, 'subject' | 'text' | 'html' | 'headers'> {
  const { groups, unsubscribeAllLink, unsubscribePostUrl } = check(content);
  const items = groups.flatMap((group) => group.items);
  const [only] = items;

  const subject =
    only && items.length === 1
      ? `${only.what}: ${only.issueKey} ${Array.from(only.title).slice(0, SUBJECT_TITLE_MAX).join('')}`
      : `${items.length} new notifications on Thrustq`;
  const intro =
    items.length === 1
      ? 'You have a new notification on Thrustq.'
      : `You have ${items.length} new notifications on Thrustq.`;

  const textLines = [subject, intro, ''];
  for (const group of groups) {
    textLines.push(group.workspaceName, '');
    for (const item of group.items) textLines.push(`${item.issueKey} ${item.title}`, item.what, item.link, '');
    textLines.push(`Open your Inbox: ${group.inboxLink}`, '');
    if (group.unsubscribe.length > 0) {
      textLines.push(`Turn off emails in ${group.workspaceName} for:`);
      for (const entry of group.unsubscribe) textLines.push(`${entry.label}: ${entry.link}`);
      textLines.push('');
    }
  }
  textLines.push(reason, `Turn off all notification emails: ${unsubscribeAllLink}`);
  const text = textLines.join('\n');

  const muted = 'class="muted" style="margin:0 0 8px;color:#55605D;font-size:13px;line-height:20px;"';
  const body = groups
    .map((group) => {
      const rows = group.items
        .map(
          (
            item,
          ) => `<tr><td style="padding:10px 0;border-top:1px solid #D9DEDC;font-family:${font};font-size:15px;line-height:22px;">
<a class="link" href="${escapeHtml(item.link)}" style="color:#0B7663;font-weight:600;text-decoration:none;">${escapeHtml(item.issueKey)}</a>
<span class="text" style="color:#141817;">${escapeHtml(item.title)}</span><br>
<span class="muted" style="color:#55605D;font-size:13px;">${escapeHtml(item.what)}</span>
</td></tr>`,
        )
        .join('\n');
      const unsubscribe = group.unsubscribe
        .map(
          (entry) =>
            `<a class="link" href="${escapeHtml(entry.link)}" style="color:#0B7663;">${escapeHtml(entry.label)}</a>`,
        )
        .join(' · ');
      return `<h2 class="text" style="margin:24px 0 8px;font-size:15px;line-height:22px;color:#141817;">${escapeHtml(group.workspaceName)}</h2>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
${rows}
</table>
<p ${muted}><a class="link" href="${escapeHtml(group.inboxLink)}" style="color:#0B7663;">Open your Inbox</a></p>
${unsubscribe ? `<p ${muted}>Turn off emails in ${escapeHtml(group.workspaceName)} for: ${unsubscribe}</p>` : ''}`;
    })
    .join('\n');

  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<title>${escapeHtml(subject)}</title>
<style>
:root { color-scheme: light dark; }
@media (prefers-color-scheme: dark) {
  .page { background-color: #0B0D0D !important; }
  .card { background-color: #121515 !important; border-color: #252B2B !important; }
  .text { color: #ECEFEE !important; }
  .muted { color: #A2ACAA !important; }
  .link { color: #52DFC2 !important; }
}
</style>
</head>
<body class="page" style="margin:0;padding:0;background-color:#F4F6F5;">
<table role="presentation" class="page" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#F4F6F5;">
<tr><td align="center" style="padding:32px 16px;">
<table role="presentation" class="card" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;background-color:#FFFFFF;border:1px solid #D9DEDC;border-radius:12px;">
<tr><td align="left" style="padding:32px;font-family:${font};font-size:15px;line-height:22px;">
<h1 class="text" style="margin:0 0 8px;font-size:20px;line-height:28px;color:#141817;">${escapeHtml(intro)}</h1>
${body}
<p ${muted.replace('margin:0 0 8px', 'margin:24px 0 8px')}>${escapeHtml(reason)}</p>
<p ${muted}><a class="link" href="${escapeHtml(unsubscribeAllLink)}" style="color:#0B7663;">Turn off all notification emails</a></p>
</td></tr>
</table>
</td></tr>
</table>
</body>
</html>
`;

  return {
    subject,
    text,
    html,
    headers: {
      'List-Unsubscribe': `<${unsubscribePostUrl}>`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    },
  };
}

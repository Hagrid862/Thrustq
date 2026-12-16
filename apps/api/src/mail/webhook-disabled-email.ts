import { escapeHtml, font } from './email-html.js';
import type { MailMessage } from './mail-transport.js';

export interface WebhookDisabledEmailContent {
  workspaceName: string;
  /** The host of the webhook's address (`hooks.example.com`), never the whole address: a path or query can be a secret. */
  host: string;
  /** Why the server turned it off, a sentence. */
  reason: string;
}

/** A line break in a name would add a line to the plain text, and to the subject, which must be one line. */
const oneLine = (value: string) => value.replace(/\s+/g, ' ').trim();

/**
 * The email to the owners of a workspace when the server turns a webhook off (P13: after 20 events in a row failed
 * every attempt, or when the webhook can no longer be served). Plain text and HTML, nothing loaded from elsewhere.
 */
export function webhookDisabledEmail(
  content: WebhookDisabledEmailContent,
): Pick<MailMessage, 'subject' | 'text' | 'html'> {
  const workspace = oneLine(content.workspaceName);
  const host = oneLine(content.host);
  const reason = oneLine(content.reason);
  const subject = `A webhook of ${workspace} was turned off`;
  const intro = `Thrustq turned off the webhook that sends events to ${host} in the workspace ${workspace}.`;
  const next = 'No events are sent to it until an owner turns it back on in the workspace settings.';

  const text = [subject, intro, `Why: ${reason}`, next].join('\n\n');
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
}
</style>
</head>
<body class="page" style="margin:0;padding:0;background-color:#F4F6F5;">
<table role="presentation" class="page" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#F4F6F5;">
<tr><td align="center" style="padding:32px 16px;">
<table role="presentation" class="card" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:440px;background-color:#FFFFFF;border:1px solid #D9DEDC;border-radius:12px;">
<tr><td align="left" style="padding:32px;font-family:${font};font-size:15px;line-height:22px;">
<h1 class="text" style="margin:0 0 16px;font-size:20px;line-height:28px;color:#141817;">${escapeHtml(`A webhook of ${workspace} was turned off`)}</h1>
<p class="text" style="margin:0 0 16px;color:#141817;">${escapeHtml(intro)}</p>
<p class="text" style="margin:0 0 16px;color:#141817;">${escapeHtml(`Why: ${reason}`)}</p>
<p class="muted" style="margin:0;color:#55605D;font-size:13px;line-height:20px;">${escapeHtml(next)}</p>
</td></tr>
</table>
</td></tr>
</table>
</body>
</html>
`;
  return { subject, text, html };
}

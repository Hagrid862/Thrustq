import type { WorkspaceRole } from '@thrustq/shared';
import { escapeHtml, font } from './email-html.js';
import type { MailMessage } from './mail-transport.js';

export interface InvitationEmailContent {
  /** The invitation link: an absolute http(s) URL to the page that accepts it. */
  link: string;
  /** Who invited: their name, or their address when they have none. */
  inviter: string;
  workspaceName: string;
  /** The team or project the invitation leads to, or null for the workspace alone. */
  scopeName: string | null;
  /** The role the invitation gives. Named in the email when it is `owner`. */
  role?: WorkspaceRole;
  /** How long the link works. */
  expiresInDays: number;
}

// Errors name the field, never its value: the link is a secret.
function check({ link, expiresInDays }: InvitationEmailContent) {
  const url = URL.parse(link);
  if (url?.protocol !== 'https:' && url?.protocol !== 'http:') {
    throw new Error('The invitation link must be an http(s) URL');
  }
  if (!Number.isInteger(expiresInDays) || expiresInDays < 1) {
    throw new Error('The expiry must be a whole number of days');
  }
  // The normalised URL has no spaces or line breaks, so it can't add lines to the plain text version.
  return url.href;
}

/** A line break in a name would add a line to the plain text, and to the subject, which must be one line. */
const oneLine = (value: string) => value.replace(/\s+/g, ' ').trim();

const ignore = "If you weren't expecting this invitation, you can ignore this email.";

/**
 * The email of an invitation (D18, F2): who invited you, to what, the link and when it expires, in plain text and
 * HTML. Like the sign-in email it loads nothing from elsewhere and has colours for dark mail clients.
 */
export function invitationEmail(content: InvitationEmailContent): Pick<MailMessage, 'subject' | 'text' | 'html'> {
  const link = check(content);
  const inviter = oneLine(content.inviter);
  const workspace = oneLine(content.workspaceName);
  const scope = content.scopeName === null ? null : oneLine(content.scopeName);
  const { expiresInDays } = content;

  const subject = `${inviter} invited you to ${workspace} on Thrustq`;
  const what = scope === null ? `the workspace ${workspace}` : `${scope} in the workspace ${workspace}`;
  // Said of the workspace: after a team or project, "as an owner" alone would read as owning that.
  const as = content.role === 'owner' ? ', as an owner of the workspace' : '';
  const intro = `${inviter} invited you to join ${what} on Thrustq${as}.`;
  const days = `${expiresInDays} ${expiresInDays === 1 ? 'day' : 'days'}`;
  const validity = `The invitation expires in ${days} and works once, for this address only.`;

  const text = [subject, intro, 'Open this link to accept it:', link, validity, ignore].join('\n\n');

  const href = escapeHtml(link);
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
  .button { background-color: #2CCDAE !important; color: #04120F !important; }
  .link { color: #52DFC2 !important; }
}
</style>
</head>
<body class="page" style="margin:0;padding:0;background-color:#F4F6F5;">
<table role="presentation" class="page" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#F4F6F5;">
<tr><td align="center" style="padding:32px 16px;">
<table role="presentation" class="card" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:440px;background-color:#FFFFFF;border:1px solid #D9DEDC;border-radius:12px;">
<tr><td align="left" style="padding:32px;font-family:${font};font-size:15px;line-height:22px;">
<h1 class="text" style="margin:0 0 16px;font-size:20px;line-height:28px;color:#141817;">${escapeHtml(`You're invited to ${workspace}`)}</h1>
<p class="text" style="margin:0 0 24px;color:#141817;">${escapeHtml(intro)}</p>
<p style="margin:0 0 24px;"><a class="button" href="${href}" style="display:inline-block;padding:10px 20px;border-radius:8px;background-color:#0B7663;color:#FFFFFF;font-weight:600;text-decoration:none;">Accept invitation</a></p>
<p class="muted" style="margin:0 0 16px;color:#55605D;font-size:13px;line-height:20px;">${escapeHtml(validity)}</p>
<p class="muted" style="margin:0 0 16px;color:#55605D;font-size:13px;line-height:20px;">If the button doesn't work, copy this address into your browser:<br><a class="link" href="${href}" style="color:#0B7663;word-break:break-all;">${href}</a></p>
<p class="muted" style="margin:0;color:#55605D;font-size:13px;line-height:20px;">${escapeHtml(ignore)}</p>
</td></tr>
</table>
</td></tr>
</table>
</body>
</html>
`;

  return { subject, text, html };
}

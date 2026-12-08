import type { MailMessage } from './mail-transport.js';

export interface SignInEmailContent {
  /** The magic link: an absolute http(s) URL to the page with the "Sign in" button. */
  link: string;
  /** The 6-digit sign-in code, as a string so leading zeros survive. */
  code: string;
  /** How long both of them work. */
  expiresInMinutes: number;
}

const htmlEntities: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (character) => htmlEntities[character] as string);

// Errors name the field, never its value: the link and the code are secrets.
function check({ link, code, expiresInMinutes }: SignInEmailContent) {
  const url = URL.parse(link);
  if (url?.protocol !== 'https:' && url?.protocol !== 'http:')
    throw new Error('The sign-in link must be an http(s) URL');
  if (!/^\d{6}$/.test(code)) throw new Error('The sign-in code must be 6 digits');
  if (!Number.isInteger(expiresInMinutes) || expiresInMinutes < 1) {
    throw new Error('The expiry must be a whole number of minutes');
  }
  // The normalised URL has no spaces or line breaks, so it can't add lines to the plain text version.
  return url.href;
}

const subject = 'Sign in to Thrustq';
const ignore = "If you didn't ask for this email, you can ignore it.";
const font = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
const monospace = 'ui-monospace,SFMono-Regular,Menlo,Consolas,monospace';

/**
 * The one email of sign-in (D16): the magic link and the code, in plain text and HTML.
 *
 * The HTML uses tables and inline styles, which mail clients understand, and no images or other remote content. The
 * inline colours are the light design tokens; clients that support it switch to the dark ones.
 */
export function signInEmail(content: SignInEmailContent): Pick<MailMessage, 'subject' | 'text' | 'html'> {
  const link = check(content);
  const { code, expiresInMinutes } = content;
  const expiry = `${expiresInMinutes} ${expiresInMinutes === 1 ? 'minute' : 'minutes'}`;
  const validity = `The link and the code expire in ${expiry}. Using one of them also uses up the other.`;

  const text = [
    subject,
    'Open this link and press "Sign in":',
    link,
    'Or type this code on the sign-in screen:',
    code,
    validity,
    ignore,
  ].join('\n\n');

  const href = escapeHtml(link);
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<title>${subject}</title>
<style>
:root { color-scheme: light dark; }
@media (prefers-color-scheme: dark) {
  .page { background-color: #0B0D0D !important; }
  .card { background-color: #121515 !important; border-color: #252B2B !important; }
  .text { color: #ECEFEE !important; }
  .muted { color: #A2ACAA !important; }
  .code { background-color: #191D1D !important; border-color: #323939 !important; }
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
<h1 class="text" style="margin:0 0 16px;font-size:20px;line-height:28px;color:#141817;">${subject}</h1>
<p class="text" style="margin:0 0 16px;color:#141817;">Open the link and press "Sign in".</p>
<p style="margin:0 0 24px;"><a class="button" href="${href}" style="display:inline-block;padding:10px 20px;border-radius:8px;background-color:#0B7663;color:#FFFFFF;font-weight:600;text-decoration:none;">Sign in</a></p>
<p class="text" style="margin:0 0 8px;color:#141817;">Or type this code on the sign-in screen:</p>
<p class="code text" style="margin:0 0 24px;padding:12px;border:1px solid #CDD3D1;border-radius:8px;background-color:#F7F9F8;color:#141817;font-family:${monospace};font-size:28px;line-height:36px;letter-spacing:6px;text-align:center;">${escapeHtml(code)}</p>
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

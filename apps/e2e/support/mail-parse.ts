export type SentEmail = { to: string; subject: string; text: string };

// Strips the colours the API's logger adds when it thinks it writes to a terminal.
// biome-ignore lint/suspicious/noControlCharactersInRegex: the escape character is the point
const ansi = /\u001b\[[0-9;]*m/g;

/**
 * Reads the emails out of the API's log. With `MAIL_TRANSPORT=local` each email is one log entry:
 * `[Nest] … LOG [LocalMailTransport] Not sent (local transport)`, then `To:`, `Subject:`, a blank line and the text,
 * up to the next entry. Oldest first.
 */
export function parseSentEmails(log: string): SentEmail[] {
  const entries = log.replace(ansi, '').split(/^(?=\[Nest\] )/m);
  const emails: SentEmail[] = [];
  for (const entry of entries) {
    const match = entry.match(
      /\[LocalMailTransport\] Not sent \(local transport\)\nTo: (.+)\nSubject: (.+)\n\n([\s\S]*)/,
    );
    if (match?.[1] && match[2] && match[3] !== undefined) {
      emails.push({ to: match[1], subject: match[2], text: match[3].trimEnd() });
    }
  }
  return emails;
}

/** What a person does with a sign-in email: open the link, or type the code. */
export function signInFrom(email: SentEmail): { link: string; code: string } {
  const link = email.text.match(/^https?:\/\/\S+\/sign-in\/confirm#token=\S+$/m)?.[0];
  const code = email.text.match(/^\d{6}$/m)?.[0];
  if (!link || !code) throw new Error(`Not a sign-in email: ${email.subject}`);
  return { link, code };
}

/** What a person does with an invitation email: open the link. */
export function invitationFrom(email: SentEmail): { link: string } {
  const link = email.text.match(/^https?:\/\/\S+$/m)?.[0];
  if (!link) throw new Error(`Not an invitation email: ${email.subject}`);
  return { link };
}

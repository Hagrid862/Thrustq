import { expect } from '@playwright/test';
import { parseSentEmails, type SentEmail } from './mail-parse';
import { apiLog } from './stack';

type Waiting = {
  /** Only emails whose subject matches. */
  subject?: RegExp;
  /** Ignore this many matching emails, the ones the test already used. `await mailbox.count(...)` gives it. */
  skip?: number;
};

/** The inbox of the people in a test: what the app sent to an address, read from the API's log. */
export const mailbox = {
  async emailsTo(to: string, { subject }: Pick<Waiting, 'subject'> = {}): Promise<SentEmail[]> {
    return parseSentEmails(await apiLog()).filter(
      (email) => email.to === to && (!subject || subject.test(email.subject)),
    );
  },

  async count(to: string, options: Pick<Waiting, 'subject'> = {}): Promise<number> {
    return (await this.emailsTo(to, options)).length;
  },

  /** Waits until an email to `to` is in the log (after the first `skip` of them) and answers the latest. */
  async waitFor(to: string, { subject, skip = 0 }: Waiting = {}): Promise<SentEmail> {
    let found: SentEmail | undefined;
    await expect
      .poll(
        async () => {
          const emails = await this.emailsTo(to, { subject });
          found = emails.length > skip ? emails.at(-1) : undefined;
          return found !== undefined;
        },
        { message: `an email to ${to}`, intervals: [100, 250, 500, 1000] },
      )
      .toBe(true);
    // `expect.poll` only returns once `found` is set.
    return found as SentEmail;
  },

  /** Asserts that no email to `to` arrives after the first `skip` of them. Looks once the API has answered. */
  async expectNone(to: string, { subject, skip = 0 }: Waiting = {}): Promise<void> {
    expect(await this.count(to, { subject })).toBe(skip);
  },
};

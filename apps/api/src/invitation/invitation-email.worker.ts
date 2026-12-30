import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { INVITATION_ACCEPT_PATH, INVITATION_EXPIRES_IN_DAYS } from '@thrustq/shared';
import { and, eq, gt, isNull, sql } from 'drizzle-orm';
import { CONFIG, type Config } from '../config/config.js';
import { Database } from '../database/database.js';
import { invitation, project, team, user, workspace } from '../database/schema.js';
import { Jobs } from '../jobs/jobs.js';
import { MailService } from '../mail/mail.service.js';
import { MailDeliveryError } from '../mail/mail-transport.js';
import { createInvitationToken, hashInvitationToken } from './invitation-token.js';
import { sendInvitationEmailJob } from './send-invitation-email.job.js';

/**
 * The worker of `invitation.send-email`. Jobs run at least once, so it acts only on an invitation that is still
 * pending and has no token yet (`token_hash` is null): a second run of the same job, a revoked or expired invitation
 * and an accepted one send nothing. A resend clears the hash, which is what makes the next run send again.
 *
 * The hash is stored before the email goes out, because the email carries the token. When the provider refuses the
 * email the hash is cleared again, so the retry sends. A process that dies between the two leaves an invitation
 * without an email, which the owner fixes by inviting again.
 */
@Injectable()
export class InvitationEmailWorker implements OnModuleInit {
  private readonly logger = new Logger(InvitationEmailWorker.name);

  constructor(
    private readonly jobs: Jobs,
    private readonly database: Database,
    private readonly mail: MailService,
    @Inject(CONFIG) private readonly config: Config,
  ) {}

  onModuleInit() {
    this.jobs.register(sendInvitationEmailJob, async ({ invitationId }) => void (await this.send(invitationId)));
  }

  /** Returns whether an email was sent. */
  async send(invitationId: string): Promise<boolean> {
    const db = this.database.db;
    const pending = [
      eq(invitation.id, invitationId),
      eq(invitation.kind, 'email'),
      isNull(invitation.tokenHash),
      isNull(invitation.acceptedAt),
      isNull(invitation.revokedAt),
      gt(invitation.expiresAt, sql`now()`),
    ];
    const [row] = await db
      .select({
        email: invitation.email,
        role: invitation.role,
        workspaceName: workspace.name,
        teamName: team.name,
        projectName: project.name,
        inviterName: user.name,
        inviterEmail: user.email,
      })
      .from(invitation)
      .innerJoin(workspace, eq(workspace.id, invitation.workspaceId))
      .innerJoin(user, eq(user.id, invitation.invitedById))
      .leftJoin(team, eq(team.id, invitation.teamId))
      .leftJoin(project, eq(project.id, invitation.projectId))
      .where(and(...pending));
    if (!row?.email) return false;

    const token = createInvitationToken();
    const tokenHash = hashInvitationToken(token);
    // The conditional update is what makes two runs at once send once.
    const stored = await db
      .update(invitation)
      .set({ tokenHash })
      .where(and(...pending))
      .returning({ id: invitation.id });
    if (stored.length === 0) return false;

    const link = new URL(INVITATION_ACCEPT_PATH, this.config.PUBLIC_APP_URL);
    // In the fragment, which browsers never send: no server, proxy or Referer header sees the token.
    link.hash = `token=${token}`;
    try {
      await this.mail.sendInvitationEmail({
        to: row.email,
        link: link.href,
        inviter: row.inviterName ?? row.inviterEmail,
        workspaceName: row.workspaceName,
        scopeName: row.projectName ?? row.teamName,
        role: row.role,
        expiresInDays: INVITATION_EXPIRES_IN_DAYS,
      });
    } catch (error) {
      // So that the retry, which looks for an invitation without a token, finds it.
      await db
        .update(invitation)
        .set({ tokenHash: null })
        .where(and(eq(invitation.id, invitationId), eq(invitation.tokenHash, tokenHash)));
      if (error instanceof MailDeliveryError) {
        // Its message is safe to log. The job is retried by its policy.
        this.logger.warn({ event: 'invitation_email_not_sent', invitationId, error: error.message });
      }
      throw error;
    }
    return true;
  }
}

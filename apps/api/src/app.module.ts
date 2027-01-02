import { Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_PIPE } from '@nestjs/core';
import { ActorGuard } from './actor/actor.guard.js';
import { ActorModule } from './actor/actor.module.js';
import { OriginGuard } from './actor/origin.guard.js';
import { AttachmentModule } from './attachment/attachment.module.js';
import { AuthModule } from './auth/auth.module.js';
import { ApiExceptionFilter, validationPipe } from './common/errors.js';
import { ConfigModule } from './config/config.module.js';
import { DataImportModule } from './data-import/import.module.js';
import { DatabaseModule } from './database/database.module.js';
import { DocumentModule } from './document/document.module.js';
import { ExampleModule } from './example/example.module.js';
import { GithubModule } from './github/github.module.js';
import { GithubAppModule } from './github-app/github-app.module.js';
import { HealthModule } from './health/health.module.js';
import { InvitationModule } from './invitation/invitation.module.js';
import { InvitationAcceptModule } from './invitation/invitation-accept.module.js';
import { IssueApiModule } from './issue-api/issue-api.module.js';
import { CleanupModule } from './jobs/cleanup.js';
import { CycleRolloverModule } from './jobs/cycle-rollover.js';
import { InboxNoticesModule } from './jobs/inbox-notices.js';
import { IssueLifecycleModule } from './jobs/issue-lifecycle.js';
import { JobsModule } from './jobs/jobs.js';
import { RecurringIssuesModule } from './jobs/recurring-issues.js';
import { LiveModule } from './live/live.module.js';
import { MailModule } from './mail/mail.module.js';
import { McpModule } from './mcp/mcp.module.js';
import { NotificationDigestModule } from './notification-digest/notification-digest.module.js';
import { PictureModule } from './picture/picture.module.js';
import { ProjectModule } from './project/project.module.js';
import { PushModule } from './push/push.module.js';
import { ResourceApiModule } from './resource-api/resource-api.module.js';
import { SentryModule } from './sentry/sentry.module.js';
import { SyncModule } from './sync/sync.module.js';
import { TeamModule } from './team/team.module.js';
import { WebhookModule } from './webhook/webhook.module.js';
import { WorkspaceModule } from './workspace/workspace.module.js';

@Module({
  imports: [
    ConfigModule,
    DatabaseModule,
    JobsModule,
    CleanupModule,
    CycleRolloverModule,
    InboxNoticesModule,
    RecurringIssuesModule,
    IssueLifecycleModule,
    MailModule,
    NotificationDigestModule,
    HealthModule,
    AuthModule,
    ActorModule,
    SyncModule,
    LiveModule,
    IssueApiModule,
    ResourceApiModule,
    McpModule,
    InvitationModule,
    InvitationAcceptModule,
    ProjectModule,
    PushModule,
    TeamModule,
    WebhookModule,
    GithubModule,
    GithubAppModule,
    SentryModule,
    DataImportModule,
    WorkspaceModule,
    PictureModule,
    AttachmentModule,
    DocumentModule,
    ExampleModule,
  ],
  providers: [
    { provide: APP_PIPE, useValue: validationPipe },
    { provide: APP_FILTER, useClass: ApiExceptionFilter },
    // In this order: a foreign `Origin` is refused (403) before the session is looked up (401).
    { provide: APP_GUARD, useExisting: OriginGuard },
    { provide: APP_GUARD, useExisting: ActorGuard },
  ],
})
export class AppModule {}

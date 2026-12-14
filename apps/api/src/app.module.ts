import { Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_PIPE } from '@nestjs/core';
import { ActorGuard } from './actor/actor.guard.js';
import { ActorModule } from './actor/actor.module.js';
import { OriginGuard } from './actor/origin.guard.js';
import { TokenScopeGuard } from './actor/token-scope.guard.js';
import { AuthModule } from './auth/auth.module.js';
import { ApiExceptionFilter, validationPipe } from './common/errors.js';
import { ConfigModule } from './config/config.module.js';
import { DatabaseModule } from './database/database.module.js';
import { ExampleModule } from './example/example.module.js';
import { HealthModule } from './health/health.module.js';
import { InvitationModule } from './invitation/invitation.module.js';
import { InvitationAcceptModule } from './invitation/invitation-accept.module.js';
import { CleanupModule } from './jobs/cleanup.js';
import { JobsModule } from './jobs/jobs.js';
import { MailModule } from './mail/mail.module.js';
import { ProjectModule } from './project/project.module.js';
import { SyncModule } from './sync/sync.module.js';
import { TeamModule } from './team/team.module.js';
import { WorkspaceModule } from './workspace/workspace.module.js';

@Module({
  imports: [
    ConfigModule,
    DatabaseModule,
    JobsModule,
    CleanupModule,
    MailModule,
    HealthModule,
    AuthModule,
    ActorModule,
    SyncModule,
    InvitationModule,
    InvitationAcceptModule,
    ProjectModule,
    TeamModule,
    WorkspaceModule,
    ExampleModule,
  ],
  providers: [
    { provide: APP_PIPE, useValue: validationPipe },
    { provide: APP_FILTER, useClass: ApiExceptionFilter },
    // In this order: a foreign `Origin` is refused (403) before the session is looked up (401).
    { provide: APP_GUARD, useExisting: OriginGuard },
    { provide: APP_GUARD, useExisting: ActorGuard },
    // After the person is known: a token's scope and the routes only a browser session may use.
    { provide: APP_GUARD, useExisting: TokenScopeGuard },
  ],
})
export class AppModule {}

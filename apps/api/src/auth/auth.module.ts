import { randomBytes } from 'node:crypto';
import { Module } from '@nestjs/common';
import { CONFIG, type Config } from '../config/config.js';
import { InvitationModule } from '../invitation/invitation.module.js';
import { MailModule } from '../mail/mail.module.js';
import { PermissionModule } from '../permission/permission.module.js';
import { RateLimitModule } from '../rate-limit/rate-limit.module.js';
import { WorkspaceModule } from '../workspace/workspace.module.js';
import { ApiTokenController } from './api-token.controller.js';
import { ApiTokenService } from './api-token.service.js';
import { AuthController } from './auth.controller.js';
import { CurrentUserService } from './current-user.service.js';
import { SessionController } from './session.controller.js';
import { SessionService } from './session.service.js';
import { SessionCookie } from './session-cookie.js';
import { SIGN_IN_CODE_KEY, SignInService } from './sign-in.service.js';
import { SignInConfirmService } from './sign-in-confirm.service.js';

// Production requires the secret. Elsewhere a random key per process works: codes just stop matching after a restart.
const codeKey = (config: Config): Buffer =>
  config.SIGN_IN_CODE_SECRET ? Buffer.from(config.SIGN_IN_CODE_SECRET, 'utf8') : randomBytes(32);

/**
 * Sign-in and sessions: `POST /api/auth/sign-in` asks for the email, `POST /api/auth/sign-in/confirm` uses it and sets
 * the session cookie, `GET /api/auth/me` says who is signed in and `POST /api/auth/sign-out` ends the session.
 * `/api/auth/sessions` lists and ends the person's own sessions. `/api/tokens` makes, lists and revokes personal access tokens. The actor guard (`ActorModule`) uses the exported
 * `SessionService`, `SessionCookie` and `ApiTokenService`.
 */
@Module({
  imports: [InvitationModule, MailModule, PermissionModule, RateLimitModule, WorkspaceModule],
  controllers: [AuthController, ApiTokenController, SessionController],
  providers: [
    SignInService,
    SignInConfirmService,
    SessionService,
    ApiTokenService,
    SessionCookie,
    CurrentUserService,
    { provide: SIGN_IN_CODE_KEY, inject: [CONFIG], useFactory: codeKey },
  ],
  exports: [SessionService, ApiTokenService, SessionCookie],
})
export class AuthModule {}

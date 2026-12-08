import { randomBytes } from 'node:crypto';
import { Module } from '@nestjs/common';
import { CONFIG, type Config } from '../config/config.js';
import { MailModule } from '../mail/mail.module.js';
import { RateLimitModule } from '../rate-limit/rate-limit.module.js';
import { AuthController } from './auth.controller.js';
import { InvitedAddress, NoInvitations } from './invited-address.js';
import { SIGN_IN_CODE_KEY, SignInService } from './sign-in.service.js';

// Production requires the secret. Elsewhere a random key per process works: codes just stop matching after a restart.
const codeKey = (config: Config): Buffer =>
  config.SIGN_IN_CODE_SECRET ? Buffer.from(config.SIGN_IN_CODE_SECRET, 'utf8') : randomBytes(32);

/** Sign-in: `POST /api/auth/sign-in` so far. Confirmation and sessions come with #81. */
@Module({
  imports: [MailModule, RateLimitModule],
  controllers: [AuthController],
  providers: [
    SignInService,
    { provide: SIGN_IN_CODE_KEY, inject: [CONFIG], useFactory: codeKey },
    // #96 replaces this with the real rule.
    { provide: InvitedAddress, useClass: NoInvitations },
  ],
})
export class AuthModule {}

import { Module } from '@nestjs/common';
import { RateLimiter } from './rate-limiter.js';

/** `RateLimiter`, for any module that limits requests: sign-in requests now, code attempts with #81. */
@Module({ providers: [RateLimiter], exports: [RateLimiter] })
export class RateLimitModule {}

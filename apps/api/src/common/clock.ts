import { Module } from '@nestjs/common';

/**
 * The current time, as one injectable thing so a test can pin it. Code whose answer depends on the date (cycles
 * start and end on whole days in UTC) reads it here, never from `new Date()` or SQL `now()`.
 */
export interface Clock {
  now(): Date;
}

export const CLOCK = Symbol('CLOCK');

export const systemClock: Clock = { now: () => new Date() };

/** Provides `CLOCK`. Tests replace it with `overrideProvider(CLOCK)`. */
@Module({ providers: [{ provide: CLOCK, useValue: systemClock }], exports: [CLOCK] })
export class ClockModule {}

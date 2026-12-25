import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import { ApiOkResponse, ApiServiceUnavailableResponse } from '@nestjs/swagger';
import { type Health, healthSchema } from '@thrustq/shared';
import { Public } from '../actor/actor.guard.js';
import { Database } from '../database/database.js';

@Controller('health')
// The platform's health check calls it without a session.
@Public()
export class HealthController {
  constructor(private readonly database: Database) {}

  @Get()
  @ApiOkResponse({ standardSchema: healthSchema })
  @ApiServiceUnavailableResponse({ description: 'The database does not answer' })
  async check(): Promise<Health> {
    let database: Health['database'];
    try {
      database = await this.database.check();
    } catch {
      throw new ServiceUnavailableException('The database does not answer');
    }
    // Stays 200 when migrations are pending: Railway's health check and the uptime monitor ask whether the API serves.
    return { status: 'ok', database, migrations: await this.database.migrationState() };
  }
}

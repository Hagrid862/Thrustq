import { Injectable } from '@nestjs/common';
import { PUSH_DEVICES_PER_PERSON, type PushDeviceInput } from '@thrustq/shared';
import { and, eq, sql } from 'drizzle-orm';
import { Database } from '../database/database.js';
import { apiToken, pushDevice } from '../database/schema.js';

/** An API token that still works: a device hears nothing once the one it was registered with is revoked or expired. */
export const tokenValid = () => sql`(${apiToken.revokedAt} is null and ${apiToken.expiresAt} > now())`;

/** The person's own side of push to the mobile app: the devices they signed in on. */
@Injectable()
export class PushDevices {
  constructor(private readonly database: Database) {}

  /**
   * Keeps a device for `userId`, with the API token that asked. A device token is one installed app, so one that
   * another person had registered there before passes to this one. A person keeps the newest
   * `PUSH_DEVICES_PER_PERSON`.
   */
  async save(userId: string, apiTokenId: string, input: PushDeviceInput): Promise<void> {
    const { platform, token } = input;
    const apnsEnvironment = input.platform === 'ios' ? input.environment : null;
    await this.database.db.transaction(async (tx) => {
      await tx
        .insert(pushDevice)
        .values({ userId, apiTokenId, platform, token, apnsEnvironment })
        .onConflictDoUpdate({
          target: pushDevice.token,
          set: {
            userId,
            apiTokenId,
            platform,
            apnsEnvironment,
            // The app asks at every start, which keeps the date: nothing made in between is left out.
            createdAt: sql`case when ${pushDevice.userId} = excluded.user_id then ${pushDevice.createdAt} else now() end`,
          },
        });
      // One whose API token ended gets nothing any more, and must not push a working device out of the limit.
      await tx.execute(sql`
        delete from ${pushDevice} where ${pushDevice.userId} = ${userId}::uuid and not exists (
          select 1 from ${apiToken} where ${apiToken.id} = ${pushDevice.apiTokenId} and ${tokenValid()})`);
      await tx.execute(sql`
        delete from ${pushDevice} where id in (
          select d.id from ${pushDevice} as d where d.user_id = ${userId}::uuid
          order by d.created_at desc, d.id desc offset ${PUSH_DEVICES_PER_PERSON})`);
    });
  }

  /** Removes the person's device of this token. Another person's is left, and the answer is the same. */
  async remove(userId: string, token: string): Promise<void> {
    await this.database.db.delete(pushDevice).where(and(eq(pushDevice.userId, userId), eq(pushDevice.token, token)));
  }
}

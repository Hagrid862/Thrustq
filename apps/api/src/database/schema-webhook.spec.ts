import { randomBytes } from 'node:crypto';
import { webhookEventSchema } from '@thrustq/shared';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { hasTestDatabase, setupTestDatabase } from '../test/database.js';
import { createTeam, createWorkspace, createWorkspaceMember } from '../test/factories.js';
import { CHECK, expectViolation, FOREIGN_KEY, UNIQUE } from '../test/violations.js';
import { type NewWebhookRow, webhook, webhookDelivery } from './schema.js';

describe.runIf(hasTestDatabase)('schema: webhook', () => {
  const database = setupTestDatabase();

  async function setup() {
    const { id: workspaceId } = await createWorkspace(database.db);
    const { userId: createdBy } = await createWorkspaceMember(database.db, { workspaceId, role: 'owner' });
    const values = (overrides: Partial<NewWebhookRow> = {}): NewWebhookRow => ({
      workspaceId,
      createdBy,
      url: 'https://hooks.example.test/x',
      events: ['issue.created'],
      secretEncrypted: randomBytes(41),
      ...overrides,
    });
    return { workspaceId, createdBy, values };
  }

  it('makes an enabled webhook for the whole workspace by default', async () => {
    const { values } = await setup();
    const [row] = await database.db.insert(webhook).values(values()).returning();
    expect(row).toMatchObject({ enabled: true, disabledReason: null, teamId: null });
  });

  it.each([
    ['an empty url', { url: '' }, 'webhook_url_check'],
    ['a url over 2,048 characters', { url: `https://x.test/${'a'.repeat(2048)}` }, 'webhook_url_check'],
    ['no events', { events: [] }, 'webhook_events_check'],
    ['an unknown event', { events: ['issue.archived' as never] }, 'webhook_events_check'],
    [
      'more events than there are',
      { events: Array(webhookEventSchema.options.length + 1).fill('issue.created') },
      'webhook_events_check',
    ],
    ['an empty secret', { secretEncrypted: Buffer.alloc(0) }, 'webhook_secret_encrypted_check'],
    ['a reason on an enabled webhook', { disabledReason: 'because' }, 'webhook_disabled_reason_check'],
    [
      'a reason over 500 characters',
      { enabled: false, disabledReason: 'x'.repeat(501) },
      'webhook_disabled_reason_check',
    ],
  ])('refuses %s', async (_, overrides, constraint) => {
    const { values } = await setup();
    await expectViolation(database.db.insert(webhook).values(values(overrides)), CHECK, constraint);
  });

  it('keeps a disabled webhook with a reason, and one paused with none', async () => {
    const { values } = await setup();
    await database.db.insert(webhook).values(values({ enabled: false, disabledReason: 'x'.repeat(500) }));
    await database.db.insert(webhook).values(values({ enabled: false }));
  });

  it('refuses a team of another workspace, and takes one of its own', async () => {
    const { workspaceId, values } = await setup();
    await expectViolation(
      database.db.insert(webhook).values(values({ teamId: (await createTeam(database.db)).id })),
      FOREIGN_KEY,
      'webhook_team_fk',
    );
    const team = await createTeam(database.db, { workspaceId });
    const [row] = await database.db
      .insert(webhook)
      .values(values({ teamId: team.id }))
      .returning();
    expect(row?.teamId).toBe(team.id);
  });

  it('keeps one attempt per event and number, and deletes its deliveries with the webhook', async () => {
    const { values } = await setup();
    const [made] = await database.db.insert(webhook).values(values()).returning();
    const delivery = {
      webhookId: made?.id ?? '',
      eventId: '0193f500-0000-7000-8000-0000000000e1',
      eventType: 'issue.created' as const,
      attempt: 1,
    };
    await database.db.insert(webhookDelivery).values(delivery);
    await expectViolation(database.db.insert(webhookDelivery).values(delivery), UNIQUE);
    await database.db.insert(webhookDelivery).values({ ...delivery, attempt: 2, statusCode: 503, durationMs: 120 });
    await expectViolation(
      database.db.insert(webhookDelivery).values({ ...delivery, attempt: 0 }),
      CHECK,
      'webhook_delivery_attempt_check',
    );
    await expectViolation(
      database.db.insert(webhookDelivery).values({ ...delivery, attempt: 3, eventType: 'issue.archived' as never }),
      CHECK,
      'webhook_delivery_event_type_check',
    );
    await expectViolation(
      database.db.insert(webhookDelivery).values({ ...delivery, attempt: 3, statusCode: 42 }),
      CHECK,
      'webhook_delivery_status_code_check',
    );
    await database.db.delete(webhook).where(eq(webhook.id, delivery.webhookId));
    expect(await database.db.select().from(webhookDelivery)).toEqual([]);
  });
});

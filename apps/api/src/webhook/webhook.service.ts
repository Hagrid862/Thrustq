import { ConflictException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import {
  type CreateWebhook,
  type UpdateWebhook,
  WEBHOOK_URL_MAX_LENGTH,
  type Webhook,
  type WebhookList,
  type WebhookWithSecret,
} from '@thrustq/shared';
import { and, desc, eq, sql } from 'drizzle-orm';
import { ValidationException } from '../common/errors.js';
import { CONFIG, type Config } from '../config/config.js';
import { type Client, Database, type Transaction } from '../database/database.js';
import { type NewWebhookRow, type WebhookRow, webhook, workspaceCounter } from '../database/schema.js';
import { type Actor, PermissionService } from '../permission/permission.service.js';
import { WebhookDelivery } from './webhook-delivery.service.js';
import { formerOwners } from './webhook-owners.js';
import { createWebhookSecret, encryptWebhookSecret, WEBHOOK_SECRET_KEY } from './webhook-secret.js';
import { shownWebhookUrl, webhookUrlProblem } from './webhook-url.js';

/** The row as the API shows it: no secret in any form, dates as ISO strings. */
export function toWebhook(row: Omit<WebhookRow, 'secretEncrypted' | 'workspaceId'>): Webhook {
  return {
    id: row.id,
    url: shownWebhookUrl(row.url, row.format),
    format: row.format,
    includePrivate: row.includePrivate,
    events: row.events,
    teamId: row.teamId,
    enabled: row.enabled,
    disabledReason: row.disabledReason,
    createdById: row.createdBy,
    urlSetById: row.urlSetBy,
    signingKeySetById: row.secretSetBy,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/**
 * Webhooks of a workspace (epic #56, P12 to P14): make, list, change, delete and rotate the secret. Owners only: someone
 * who isn't a member of the workspace gets 404, a member gets 403, and every method runs as the signed-in person in
 * the workspace they name (`PermissionService.actingWorkspace`) or in the webhook's (#716). The routes are for a browser session only: no API token reaches them.
 *
 * The signing secret is made here, shown once in the answer of `create` and of `rotateSecret`, and stored only
 * encrypted (`webhook-secret.ts`). No method returns it otherwise, and nothing logs it: the log says that a webhook was
 * made, changed, rotated or deleted, by id.
 *
 * Delivery, retries and the SSRF guard are `webhook-delivery.service.ts` (#443), which also turns off a webhook whose
 * creator, or the owner who last set its address or secret, is no longer an owner (`webhook-owners.ts`).
 */
@Injectable()
export class WebhookService {
  private readonly logger = new Logger(WebhookService.name);
  private readonly production: boolean;

  constructor(
    private readonly database: Database,
    private readonly permissions: PermissionService,
    private readonly delivery: WebhookDelivery,
    @Inject(WEBHOOK_SECRET_KEY) private readonly key: Buffer,
    @Inject(CONFIG) config: Config,
  ) {
    this.production = config.NODE_ENV === 'production';
  }

  /** `POST /api/webhooks`: the webhook, and its secret, which is shown only here and at a rotation. */
  async create(userId: string, input: CreateWebhook, workspaceId?: string): Promise<WebhookWithSecret> {
    return this.database.transaction(async (tx) => {
      const actor = await this.ownerActor(tx, userId, workspaceId);
      // After the role check: a member is 403 whatever they send.
      const url = this.canonicalUrl(input.url);
      const teamId = input.teamId ?? null;
      if (teamId) await this.permissions.assertCanSeeTeam(tx, actor, teamId);
      // The id is needed before the row: the secret is bound to it.
      const [made] = await tx.execute<{ id: string }>(sql`select uuidv7() as id`).then((result) => result.rows);
      const id = made?.id ?? '';
      const secret = createWebhookSecret();
      const values: NewWebhookRow = {
        id,
        workspaceId: actor.workspaceId,
        createdBy: userId,
        // They answer for the address and the secret too, also after another owner takes the webhook over.
        urlSetBy: userId,
        secretSetBy: userId,
        url,
        events: input.events,
        teamId,
        format: input.format ?? 'json',
        includePrivate: (input.format ?? 'json') !== 'json' && input.includePrivate === true,
        secretEncrypted: encryptWebhookSecret(this.key, id, secret),
        // Delivery (#443) sends what happens from now on, never the history.
        changeSeq: await this.currentSeq(tx, actor.workspaceId),
      };
      const [row] = await tx.insert(webhook).values(values).returning();
      if (!row) throw new Error('The webhook was not inserted');
      this.logger.log(`webhook ${row.id} made in workspace ${actor.workspaceId}`);
      return { webhook: toWebhook(row), secret };
    });
  }

  /** `GET /api/webhooks`: the workspace's webhooks, newest first. Never a secret. */
  async list(userId: string, workspaceId: string | undefined): Promise<WebhookList> {
    const actor = await this.ownerActor(this.database.db, userId, workspaceId);
    const rows = await this.database.db
      .select()
      .from(webhook)
      .where(eq(webhook.workspaceId, actor.workspaceId))
      .orderBy(desc(webhook.createdAt), desc(webhook.id));
    return { webhooks: rows.map(toWebhook) };
  }

  /**
   * `PATCH /api/webhooks/{webhookId}`: the url, the events, the team (`null` for the whole workspace) and `enabled`.
   * Turning it on clears the reason the server turned it off; turning it off by hand leaves no reason. Turning on a
   * webhook whose creator is no longer an owner makes the signed-in owner its creator (#527). A new address makes the
   * signed-in owner answer for it. Turning it off by hand keeps what already waits to be sent, for when it is turned on
   * again (#584). Standing in for a former owner needs `confirmedUrl`, the address the request leaves: the owner's page
   * may be older than what that person did, and then asks nothing.
   */
  async update(userId: string, webhookId: string, input: UpdateWebhook): Promise<Webhook> {
    return this.database.transaction(async (tx) => {
      const actor = await this.ownerOfWebhook(tx, userId, webhookId);
      const current = await this.lock(tx, actor, webhookId);
      // A chat webhook's address is answered masked: sent back as it was read, it is not a new address.
      const masked = current.format !== 'json' && input.url === shownWebhookUrl(current.url, current.format);
      const sent = masked ? undefined : input.url;
      const url = sent === undefined ? undefined : this.canonicalUrl(sent);
      if (input.teamId) await this.permissions.assertCanSeeTeam(tx, actor, input.teamId);
      if (input.enabled === false && current.enabled) await this.delivery.queueBeforePause(tx, webhookId);
      // A webhook turned back on sends what happens from then on: what happened while it was off is not replayed.
      const resumed = input.enabled === true && !current.enabled;
      // #527: the owner who revives a webhook that lost its creator becomes its creator, so it acts with their
      // visibility from the first event on. They also stand in for a former owner who had set its address or secret.
      // Without that the delivery job would turn it off again within 10 seconds.
      const former = resumed ? await formerOwners(this.permissions, tx, current) : [];
      if (former.length > 0 && input.confirmedUrl !== shownWebhookUrl(url ?? current.url, current.format)) {
        throw new ConflictException(
          'Someone who made this webhook or set its address or secret is no longer an owner. Check the address, then confirm to turn it on.',
        );
      }
      const adopted = former.includes(current.createdBy);
      // The address as it is stored: sending the same one again changes nothing.
      const moved = url !== undefined && url !== current.url;
      // What waited when the server turned it off, or for someone who is no longer an owner, is not sent. Neither is
      // what was chosen for another team than the one it is given now.
      // An id may come in upper case; the database answers in lower case.
      const rescoped = input.teamId != null && input.teamId.toLowerCase() !== current.teamId;
      if (rescoped) await this.delivery.giveUpWaiting(tx, webhookId, 'team_changed');
      else if (resumed && (former.length > 0 || current.disabledReason !== null))
        await this.delivery.giveUpWaiting(tx, webhookId);
      // Another address, or a fresh start: a `429`'s wait and the slowness were about what was there before.
      const startsAfresh = resumed || moved;
      const values = {
        ...this.standIn(current, former, userId),
        ...(url !== undefined && { url }),
        ...(moved && { urlSetBy: userId }),
        ...(input.events !== undefined && { events: input.events }),
        ...(input.includePrivate !== undefined &&
          current.format !== 'json' && { includePrivate: input.includePrivate }),
        ...(input.teamId !== undefined && { teamId: input.teamId }),
        ...(input.enabled !== undefined && { enabled: input.enabled, disabledReason: null }),
        ...(resumed && { changeSeq: await this.currentSeq(tx, actor.workspaceId), consecutiveFailures: 0 }),
        ...(startsAfresh && { heldUntil: null, limitedSince: null, slow: false }),
      };
      // Nothing left to set: a chat webhook's masked address sent back, or a choice a JSON webhook has no use for.
      if (Object.keys(values).length === 0) return toWebhook(current);
      const [row] = await tx.update(webhook).set(values).where(eq(webhook.id, webhookId)).returning();
      if (!row) throw new NotFoundException();
      this.logger.log(`webhook ${row.id} ${adopted ? 'taken over and turned on' : 'changed'}`);
      return toWebhook(row);
    });
  }

  /** `DELETE /api/webhooks/{webhookId}`: removes the webhook and its deliveries. Answers with what was removed. */
  async remove(userId: string, webhookId: string): Promise<Webhook> {
    return this.database.transaction(async (tx) => {
      const actor = await this.ownerOfWebhook(tx, userId, webhookId);
      const row = await this.lock(tx, actor, webhookId);
      await tx.delete(webhook).where(eq(webhook.id, webhookId));
      this.logger.log(`webhook ${row.id} deleted`);
      return toWebhook(row);
    });
  }

  /**
   * `POST /api/webhooks/{webhookId}/take-over` (#446, #527): the signed-in owner becomes the creator, the person whose
   * visibility the webhook acts with (P12). Owners see every project, so the change shows nobody anything new. It does
   * not turn the webhook on: that is its own step (which alone also takes over a webhook that lost its creator).
   * Whoever set the address and the secret still answers for them, so turning it on still asks when they are no longer
   * an owner.
   */
  async takeOver(userId: string, webhookId: string): Promise<Webhook> {
    return this.database.transaction(async (tx) => {
      const actor = await this.ownerOfWebhook(tx, userId, webhookId);
      const current = await this.lock(tx, actor, webhookId);
      const former = await formerOwners(this.permissions, tx, current);
      // As when it is turned on: what waited for someone who is no longer an owner is not sent with another's eyes.
      if (!current.enabled && former.length > 0) await this.delivery.giveUpWaiting(tx, webhookId);
      const [row] = await tx
        .update(webhook)
        // A null is the maker: an API from before migration 0033 made the webhook.
        .set({
          createdBy: userId,
          urlSetBy: current.urlSetBy ?? current.createdBy,
          secretSetBy: current.secretSetBy ?? current.createdBy,
        })
        .where(eq(webhook.id, webhookId))
        .returning();
      if (!row) throw new NotFoundException();
      this.logger.log(`webhook ${row.id} taken over`);
      return toWebhook(row);
    });
  }

  /**
   * `POST /api/webhooks/{webhookId}/rotate-secret`: a new secret, shown once. The old one stops signing at once: there is
   * no overlap, so the receiver changes its copy right after the call.
   */
  async rotateSecret(userId: string, webhookId: string): Promise<WebhookWithSecret> {
    return this.database.transaction(async (tx) => {
      const actor = await this.ownerOfWebhook(tx, userId, webhookId);
      await this.lock(tx, actor, webhookId);
      const secret = createWebhookSecret();
      const [row] = await tx
        .update(webhook)
        .set({ secretEncrypted: encryptWebhookSecret(this.key, webhookId, secret), secretSetBy: userId })
        .where(eq(webhook.id, webhookId))
        .returning();
      if (!row) throw new NotFoundException();
      this.logger.log(`webhook ${row.id} secret rotated`);
      return { webhook: toWebhook(row), secret };
    });
  }

  /** 400 `validation_failed` on `url`, like a body that does not match its schema. Answers the parsed form, which is what is stored. */
  private canonicalUrl(url: string): string {
    const problem = webhookUrlProblem(url, this.production);
    const parsed = problem ? null : URL.parse(url);
    if (problem || !parsed)
      throw new ValidationException([{ path: ['url'], message: problem ?? 'Must be an absolute URL' }]);
    // The stored form can be longer than the input (non-ASCII is percent-encoded), and the column's check is on it.
    if (parsed.href.length > WEBHOOK_URL_MAX_LENGTH)
      throw new ValidationException([
        { path: ['url'], message: `Must be at most ${WEBHOOK_URL_MAX_LENGTH} characters once encoded` },
      ]);
    return parsed.href;
  }

  /** `userId` takes the place of every former owner who answered for the webhook. */
  private standIn(hook: WebhookRow, former: readonly string[], userId: string) {
    const lost = (who: string | null) => who !== null && former.includes(who);
    return {
      ...(lost(hook.createdBy) && { createdBy: userId }),
      ...(lost(hook.urlSetBy) && { urlSetBy: userId }),
      ...(lost(hook.secretSetBy) && { secretSetBy: userId }),
    };
  }

  /** The `seq` the workspace's change log has reached: where a webhook starts reading (#443). */
  private async currentSeq(tx: Transaction, workspaceId: string): Promise<number> {
    const [counter] = await tx
      .select({ lastSeq: workspaceCounter.lastSeq })
      .from(workspaceCounter)
      .where(eq(workspaceCounter.workspaceId, workspaceId));
    return counter?.lastSeq ?? 0;
  }

  /**
   * The named workspace, or the person's only one (`PermissionService.actingWorkspace`), and the check that they are an
   * owner of it: 404 outside it, 403 for a member.
   */
  async ownerActor(client: Client, userId: string, workspaceId?: string): Promise<Actor> {
    const actor = await this.permissions.actingWorkspace(client, userId, workspaceId);
    await this.permissions.assertOwner(client, actor);
    return actor;
  }

  /** `ownerActor` in the workspace of the webhook named: 404 for one that doesn't exist. */
  async ownerOfWebhook(client: Client, userId: string, webhookId: string): Promise<Actor> {
    const actor = await this.permissions.actorOfRow(client, userId, 'webhook', webhookId);
    await this.permissions.assertOwner(client, actor);
    return actor;
  }

  /** The webhook of the actor's workspace, not locked; a webhook of another workspace is not found. */
  async find(client: Client, actor: Actor, webhookId: string): Promise<WebhookRow> {
    const [row] = await client
      .select()
      .from(webhook)
      .where(and(eq(webhook.id, webhookId), eq(webhook.workspaceId, actor.workspaceId)));
    if (!row) throw new NotFoundException();
    return row;
  }

  /** The webhook of the actor's workspace, locked until the commit; a webhook of another workspace is not found. */
  async lock(tx: Transaction, actor: Actor, webhookId: string): Promise<WebhookRow> {
    const [row] = await tx
      .select()
      .from(webhook)
      .where(and(eq(webhook.id, webhookId), eq(webhook.workspaceId, actor.workspaceId)))
      .for('update');
    if (!row) throw new NotFoundException();
    return row;
  }
}

import { NotFoundException } from '@nestjs/common';
import { DOCUMENT_TEMPLATE_LIMIT } from '@thrustq/shared';
import { and, eq, sql } from 'drizzle-orm';
import { documentTemplate } from '../../database/schema.js';
import { changes } from '../change-writer.js';
import { type MutationContext, type MutationHandler, MutationRejection } from '../mutation.js';

// `document_template.create`, `.update` and `.delete` (#810; online), with the permission rules of issue templates: a
// workspace template is the owners' and admins' to change, a team template anyone's who sees its team. A person who
// can't see a template gets `not_found`, as for one that does not exist.

/** The template, locked and visible to the person, who may change it. */
async function lockTemplate({ tx, actor, permissions }: MutationContext, templateId: string) {
  const [current] = await tx
    .select()
    .from(documentTemplate)
    .where(and(eq(documentTemplate.id, templateId), eq(documentTemplate.workspaceId, actor.workspaceId)))
    .for('update');
  if (!current) throw new NotFoundException();
  if (current.teamId !== null) await permissions.assertCanSeeTeam(tx, actor, current.teamId);
  else {
    // A guest never gets a workspace template, so for them it does not exist.
    if ((await permissions.assertMember(tx, actor)).role === 'guest') throw new NotFoundException();
    await permissions.assertAdmin(tx, actor);
  }
  return current;
}

const idConflict = () => new MutationRejection('id_conflict', 'This id is already in use');

export const documentTemplateCreate: MutationHandler<'document_template.create'> = async (args, context) => {
  const { tx, actor, permissions } = context;
  const { id, team_id: teamId, name, title, content, icon, color } = args;
  if (teamId === null) await permissions.assertAdmin(tx, actor);
  else await permissions.assertCanSeeTeam(tx, actor, teamId);

  // Held until the commit, so two creates at once can't both pass the limit.
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`document-templates:${actor.workspaceId}`}, 0))`,
  );
  const [taken] = await tx
    .select({ id: documentTemplate.id })
    .from(documentTemplate)
    .where(eq(documentTemplate.id, id));
  if (taken) throw idConflict();
  const [held] = await tx
    .select({ count: sql<number>`count(*)::int` })
    .from(documentTemplate)
    .where(eq(documentTemplate.workspaceId, actor.workspaceId));
  if ((held?.count ?? 0) >= DOCUMENT_TEMPLATE_LIMIT) {
    throw new MutationRejection('validation_failed', `At most ${DOCUMENT_TEMPLATE_LIMIT} templates`);
  }
  const created = await tx
    .insert(documentTemplate)
    .values({
      id,
      workspaceId: actor.workspaceId,
      teamId,
      name,
      title,
      content,
      icon,
      color,
      createdBy: actor.userId,
    })
    .onConflictDoNothing()
    .returning({ id: documentTemplate.id });
  if (created.length === 0) throw idConflict();
  await changes.upsert(tx, 'document_template', id);
  return {};
};

/** `document_template.update`. Values the template already has are a no-op that writes no change. */
export const documentTemplateUpdate: MutationHandler<'document_template.update'> = async (args, context) => {
  const { tx } = context;
  const { template_id: templateId, ...fields } = args;
  const current = await lockTemplate(context, templateId);
  const keys = ['name', 'title', 'content', 'icon', 'color'] as const;
  if (keys.every((key) => current[key] === fields[key])) return {};
  await tx.update(documentTemplate).set(fields).where(eq(documentTemplate.id, current.id));
  await changes.upsert(tx, 'document_template', current.id);
  return {};
};

export const documentTemplateDelete: MutationHandler<'document_template.delete'> = async ({ template_id }, context) => {
  const { tx } = context;
  const current = await lockTemplate(context, template_id);
  const removed = await tx.delete(documentTemplate).where(eq(documentTemplate.id, current.id)).returning();
  await changes.delete(tx, 'document_template', removed);
  return {};
};

'use client';

import { IconBell, IconBellOff, IconPlus, IconTarget, IconTrash } from '@tabler/icons-react';
import {
  isWorkspaceAdmin,
  nameSchema,
  type ParsedMutationArgs,
  type ProjectHealth,
  type ProjectIcon,
  type SyncRow,
} from '@thrustq/shared';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { cx } from '../lib/cx';
import { sendInitiativeMutation } from '../lib/initiative/initiative-mutations';
import {
  type InitiativeListRow,
  selectAtDeepest,
  selectInitiativeHealth,
  selectInitiativeProgress,
  selectInitiativeSubscribed,
  selectInitiativeTimeline,
  selectInitiativeUpdates,
  selectParentChoices,
  selectSubInitiatives,
} from '../lib/initiative/select';
import { INITIATIVE_STATUSES, initiativeStatusNames, initiativeStatusShapes } from '../lib/initiative/status';
import { uuid7 } from '../lib/local-db/uuid7';
import { progressSentence, progressText } from '../lib/project/format';
import { routes } from '../lib/routes';
import { useQuery, useRow, useStoreStatus, useUser, useWorkspaceRole } from '../lib/store';
import { useConnectionGuard, useSyncEngine, useSyncIdentity, useSyncStatus } from '../lib/sync/provider';
import { toast } from '../lib/toast';
import { Button } from './button';
import { ConfirmDialog } from './confirm-dialog';
import { EditableTitle } from './editable-title';
import { EmptyBody } from './empty-state';
import { FavoriteButton } from './favorite-button';
import { HeaderButton, tallButtonsOnPhone } from './header-button';
import { headerCrumb, headerCrumbSlash } from './header-link';
import { HealthBadge } from './health-badge';
import { Icon } from './icon';
import { InitiativeProjects } from './initiative-projects';
import { LazyCreateInitiativeDialog } from './lazy-create-initiative-dialog';
import { listCardClass, listLinkClass, listMetaClass, listRowClass } from './list-card';
import { useOwnerChoices } from './owner-choices';
import { ProgressBar } from './progress-bar';
import { ProjectGlyph } from './project-icon';
import { DescriptionSection, useSent } from './property-fields';
import {
  detailColumnClass,
  detailGridClass,
  PropertyList,
  PropertyRow,
  propertyCardClass,
  ValueText,
} from './property-list';
import { AppearanceRow, ChoiceRow, DateRow, PersonRow } from './property-rows';
import { RowMenu } from './row-menu';
import { sectionHeading } from './section-heading';
import { ShellContent } from './shell-content';
import { ShellHeader } from './shell-header';
import { ShellNotFound } from './shell-not-found';
import { ShellPlaceholder } from './shell-placeholder';
import { StatusIcon } from './status-icon';
import { Timeline } from './timeline';
import { Updates } from './updates';

const TITLE = 'Initiative';

/** The "Part of" row's choice for none. */
const NO_PARENT = 'none';

/**
 * An initiative (#709), `/{workspace}/initiative/{id}`: its properties, description, projects, their timeline and its
 * updates. Every member sees it and changes it, with a connection; what is about projects (the list, the progress, the
 * timeline) is of the projects this person sees.
 */
export function InitiativePage({ workspace, initiativeId }: { workspace: string; initiativeId: string }) {
  const identity = useSyncIdentity();
  const status = useStoreStatus();
  const sync = useSyncStatus();
  const initiative = useRow('initiative', initiativeId);

  if (!identity || status !== 'ready') return <ShellPlaceholder title={TITLE} />;
  if (!initiative) return sync.hasCopy ? <ShellNotFound /> : <ShellPlaceholder title={TITLE} />;
  return <Initiative key={initiative.id} workspace={workspace} initiative={initiative} userId={identity.userId} />;
}

type Change = Omit<ParsedMutationArgs<'initiative.update'>, 'initiative_id'>;

function Initiative({
  workspace,
  initiative,
  userId,
}: {
  workspace: string;
  initiative: SyncRow<'initiative'>;
  userId: string;
}) {
  const engine = useSyncEngine();
  const { unavailable } = useConnectionGuard();
  const manages = isWorkspaceAdmin(useWorkspaceRole(userId));
  const { id } = initiative;
  const health = useQuery(`initiative-health:${id}`, (query) => selectInitiativeHealth(query, id));
  const updates = useQuery(`initiative-updates:${id}`, (query) => selectInitiativeUpdates(query, id));
  const progress = useQuery(`initiative-progress:${id}:${userId}`, (query) =>
    selectInitiativeProgress(query, id, userId),
  );
  const children = useQuery(`sub-initiatives:${id}:${userId}`, (query) => selectSubInitiatives(query, id, userId));
  const parent = useRow('initiative', initiative.parent_id);
  const timeline = useQuery(`initiative-timeline:${id}:${userId}`, (query) =>
    selectInitiativeTimeline(query, id, userId),
  );

  /** Sends one change of a property, and says when the server didn't take it. Answers whether it did. */
  const set = async (change: Change): Promise<boolean> => {
    const failure = await sendInitiativeMutation(engine, 'initiative.update', { initiative_id: id, ...change });
    if (failure) toast(failure);
    return failure === null;
  };

  return (
    <>
      <ShellHeader
        breadcrumb={
          <nav aria-label="Breadcrumb">
            <ol className="flex min-w-0 items-baseline text-header-title">
              <li className="flex min-w-0 shrink-0 items-baseline">
                <Link href={routes.initiatives(workspace)} className={headerCrumb}>
                  Initiatives
                </Link>
              </li>
              {parent && (
                <li className="flex min-w-0 items-baseline">
                  <span aria-hidden className={headerCrumbSlash}>
                    /
                  </span>
                  <Link href={routes.initiative(workspace, parent.id)} className={headerCrumb}>
                    {parent.name}
                  </Link>
                </li>
              )}
              {/* A phone has no room for it beside the buttons, and the heading right under says it in full. */}
              <li className="flex min-w-0 items-baseline max-md:hidden">
                <span aria-hidden className={headerCrumbSlash}>
                  /
                </span>
                <span aria-current="page" className="truncate">
                  {initiative.name}
                </span>
              </li>
            </ol>
          </nav>
        }
        actions={
          <>
            <FavoriteButton kind="initiative" targetId={id} />
            <FollowInitiative initiativeId={id} userId={userId} />
            {(manages || initiative.creator_id === userId) && (
              <InitiativeMenu workspace={workspace} initiative={initiative} nested={children.length > 0} />
            )}
          </>
        }
      />
      <ShellContent>
        <div className={detailGridClass}>
          <div className={cx('lg:row-start-1', detailColumnClass)}>
            {/* The field's own padding sits outside the column, so the name starts where the text under it does. */}
            <div className="-mx-8 flex items-center gap-4">
              {/* The icon stands before the name, as on a project's overview. */}
              <ProjectGlyph project={initiative} className="ml-8" />
              <div className="min-w-0 flex-1">
                <Name value={initiative.name} disabled={Boolean(unavailable)} save={(name) => set({ name })} />
              </div>
            </div>
          </div>
          <Properties
            initiative={initiative}
            set={set}
            health={health}
            progress={progress}
            className={cx(propertyCardClass, 'lg:row-span-2')}
          />
          <div className={cx('flex min-w-0 flex-col gap-32 lg:row-start-2', detailColumnClass, tallButtonsOnPhone)}>
            <DescriptionSection
              stored={initiative.description}
              readOnly={false}
              unavailable={unavailable}
              save={(description) => set({ description })}
              headingId="initiative-description-heading"
              placeholder="What is this initiative for?"
            />
            <SubInitiatives workspace={workspace} initiativeId={id} rows={children} />
            <InitiativeProjects workspace={workspace} initiativeId={id} userId={userId} />
            {timeline.length > 0 && (
              <div className="flex flex-col gap-8">
                <h2 className={sectionHeading}>Timeline</h2>
                <div className={cx(listCardClass, 'overflow-hidden')}>
                  <Timeline workspace={workspace} sections={[{ key: id, projects: timeline }]} />
                </div>
              </div>
            )}
            <Updates
              headingId="initiative-updates-heading"
              listLabel="Initiative updates"
              label="Initiative update"
              placeholder="How is the initiative going?"
              updates={updates}
              unavailable={unavailable}
              readOnly={false}
              manages={manages}
              onPost={(value, body) =>
                sendInitiativeMutation(engine, 'initiative_update.create', {
                  id: uuid7(),
                  initiative_id: id,
                  health: value,
                  body,
                })
              }
              onEdit={(updateId, value, body) =>
                sendInitiativeMutation(engine, 'initiative_update.edit', {
                  initiative_update_id: updateId,
                  health: value,
                  body,
                })
              }
              onDelete={(updateId) =>
                sendInitiativeMutation(engine, 'initiative_update.delete', { initiative_update_id: updateId })
              }
            />
          </div>
        </div>
      </ShellContent>
    </>
  );
}

const nameRule = { schema: nameSchema, tooLong: 'Enter a name of 80 characters or fewer.' };

/** The name, edited in place: the page's `h1`. It shows what was sent until the pull brings it. */
function Name({
  value,
  disabled,
  save,
}: {
  value: string;
  disabled: boolean;
  save: (name: string) => Promise<boolean>;
}) {
  const [sent, send] = useSent(value, save);
  return (
    <EditableTitle
      label="Name"
      placeholder="Initiative name"
      title={sent}
      canEdit={!disabled}
      rule={nameRule}
      save={send}
    />
  );
}

/** "Subscribe" or "Unsubscribe": whether the person is told of the initiative's updates (#810). */
function FollowInitiative({ initiativeId, userId }: { initiativeId: string; userId: string }) {
  const engine = useSyncEngine();
  const { unavailable } = useConnectionGuard();
  const subscribed = useQuery(`initiative-subscribed:${userId}:${initiativeId}`, (query) =>
    selectInitiativeSubscribed(query, userId, initiativeId),
  );
  const toggle = async () => {
    if (unavailable) return;
    const name = subscribed ? 'initiative.unsubscribe' : 'initiative.subscribe';
    const failure = await sendInitiativeMutation(engine, name, { initiative_id: initiativeId });
    if (failure) toast(failure);
  };
  return (
    <HeaderButton
      variant="secondary"
      icon={subscribed ? IconBellOff : IconBell}
      aria-disabled={unavailable ? true : undefined}
      title={unavailable ?? undefined}
      onClick={toggle}
    >
      {subscribed ? 'Unsubscribe' : 'Subscribe'}
    </HeaderButton>
  );
}

/** The initiatives that are part of this one (#810), and the way to add one. */
function SubInitiatives({
  workspace,
  initiativeId,
  rows,
}: {
  workspace: string;
  initiativeId: string;
  rows: InitiativeListRow[];
}) {
  const router = useRouter();
  const { unavailable } = useConnectionGuard();
  const [creating, setCreating] = useState(false);
  const deepest = useQuery(`initiative-depth:${initiativeId}`, (query) => selectAtDeepest(query, initiativeId));
  const add = !deepest && (
    <Button
      size="small"
      icon={IconPlus}
      aria-haspopup="dialog"
      aria-disabled={unavailable ? true : undefined}
      onClick={() => {
        if (!unavailable) setCreating(true);
      }}
    >
      New sub-initiative
    </Button>
  );
  return (
    <section aria-labelledby="sub-initiatives-heading" className="flex flex-col gap-8">
      <div className="flex min-h-button items-center justify-between gap-8">
        <h2 id="sub-initiatives-heading" className={sectionHeading}>
          Sub-initiatives
        </h2>
        {rows.length > 0 && add}
      </div>
      {rows.length === 0 ? (
        <EmptyBody compact icon={IconTarget} sentence="No sub-initiatives yet" hint="Break the goal into smaller ones.">
          {add}
        </EmptyBody>
      ) : (
        <ul className={cx('@container', listCardClass)}>
          {rows.map((row) => (
            <li key={row.initiative.id} className={listRowClass}>
              <span className="flex min-w-0 flex-1 items-center gap-8">
                <ProjectGlyph project={row.initiative} />
                <Link href={routes.initiative(workspace, row.initiative.id)} className={listLinkClass}>
                  <span className="block truncate">{row.initiative.name}</span>
                </Link>
              </span>
              <span className={listMetaClass}>
                <span className="flex items-center gap-6 text-small text-text-secondary max-md:hidden @min-[640px]:w-96">
                  <StatusIcon status={initiativeStatusShapes[row.initiative.status]} aria-hidden />
                  {initiativeStatusNames[row.initiative.status]}
                </span>
                <span className="flex empty:hidden @min-[640px]:w-80 @min-[640px]:empty:block">
                  {row.health && <HealthBadge health={row.health} />}
                </span>
                <ProgressBar label={`Progress of ${row.initiative.name}`} done={row.done} total={row.total} />
                <span className="min-w-88 text-small text-text-tertiary tabular-nums @min-[640px]:min-w-128">
                  {progressSentence(row)}
                </span>
              </span>
            </li>
          ))}
        </ul>
      )}
      <LazyCreateInitiativeDialog
        open={creating}
        onOpenChange={setCreating}
        onCreated={(id) => router.push(routes.initiative(workspace, id))}
        parentId={initiativeId}
      />
    </section>
  );
}

/** The header's "…": what else can be done with the initiative. */
function InitiativeMenu({
  workspace,
  initiative,
  nested,
}: {
  workspace: string;
  initiative: SyncRow<'initiative'>;
  /** It has sub-initiatives, which stay. */
  nested: boolean;
}) {
  const engine = useSyncEngine();
  const router = useRouter();
  const { unavailable } = useConnectionGuard();
  const [deleting, setDeleting] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const remove = async () => {
    const failure = await sendInitiativeMutation(engine, 'initiative.delete', { initiative_id: initiative.id });
    if (failure) {
      toast(failure);
      throw new Error(failure);
    }
    router.replace(routes.initiatives(workspace));
  };
  return (
    <>
      <RowMenu
        ref={button}
        size="default"
        label="Initiative actions"
        items={[
          {
            id: 'delete',
            label: 'Delete initiative',
            icon: IconTrash,
            tone: 'danger',
            onSelect: () => setDeleting(true),
          },
        ]}
      />
      <ConfirmDialog
        title={`Delete ${initiative.name}?`}
        confirmLabel="Delete initiative"
        tone="danger"
        unavailable={unavailable ?? undefined}
        open={deleting}
        onOpenChange={setDeleting}
        returnFocus={button}
        onConfirm={remove}
      >
        Its updates are deleted with it. Its projects stay as they are.
        {nested && ' Its sub-initiatives move up a level.'} It can’t be brought back.
      </ConfirmDialog>
    </>
  );
}

const statusChoices = INITIATIVE_STATUSES.map((value) => ({
  value,
  label: initiativeStatusNames[value],
  leading: <StatusIcon status={initiativeStatusShapes[value]} aria-hidden />,
}));

/** How the initiative is doing, then what can be changed about it: the card beside the page's text. */
function Properties({
  initiative,
  set,
  health,
  progress,
  className,
}: {
  initiative: SyncRow<'initiative'>;
  set: (change: Change) => Promise<boolean>;
  health: ProjectHealth | null;
  progress: { done: number; total: number };
  className: string;
}) {
  const { unavailable } = useConnectionGuard();
  const disabled = Boolean(unavailable);
  const [status, setStatus] = useSent(initiative.status, (value) => set({ status: value }));
  const [ownerId, setOwner] = useSent(initiative.owner_id, (value) => set({ owner_id: value }));
  const [targetDate, setTargetDate] = useSent(initiative.target_date, (value) => set({ target_date: value }));
  const [icon, setIcon] = useSent(initiative.icon, (value) => set({ icon: value as ProjectIcon | null }));
  const [color, setColor] = useSent(initiative.color, (value) => set({ color: value }));
  const [parentId, setParent] = useSent(initiative.parent_id, (value) => set({ parent_id: value }));
  const parents = useQuery(`initiative-parents:${initiative.id}`, (query) => selectParentChoices(query, initiative.id));
  const owner = useUser(ownerId);
  const people = useOwnerChoices();
  const parentChoices = [
    { value: NO_PARENT, label: 'No parent initiative', muted: true, leading: <Icon as={IconTarget} /> },
    ...parents.map((row) => ({ value: row.id, label: row.name, leading: <ProjectGlyph project={row} /> })),
  ];

  return (
    <section aria-labelledby="initiative-properties-heading" className={cx('flex flex-col gap-8', className)}>
      <h2 id="initiative-properties-heading" className="sr-only">
        Properties
      </h2>
      <PropertyList
        summary={
          <>
            {health && <HealthBadge health={health} />}
            <span className="truncate tabular-nums">{progressText(progress)}</span>
          </>
        }
      >
        <PropertyRow name="Health">
          <ValueText>
            {health ? <HealthBadge health={health} /> : <span className="text-text-tertiary">No updates</span>}
          </ValueText>
        </PropertyRow>
        <PropertyRow name="Progress">
          <ValueText>
            <ProgressBar label="Progress of the initiative" {...progress} className="w-40" />
            <span className="truncate tabular-nums">{progressText(progress)}</span>
          </ValueText>
        </PropertyRow>
        <ChoiceRow name="Status" value={status} choices={statusChoices} onChange={setStatus} disabled={disabled} />
        <PersonRow
          name="Owner"
          person={owner}
          people={people}
          value={ownerId}
          nobody="No owner"
          onChange={setOwner}
          disabled={disabled}
        />
        <DateRow name="Target date" value={targetDate} onChange={setTargetDate} disabled={disabled} />
        <ChoiceRow
          name="Part of"
          label="Change parent initiative"
          value={parentId ?? NO_PARENT}
          choices={parentChoices}
          onChange={(value) => setParent(value === NO_PARENT ? null : value)}
          disabled={disabled}
        />
        <AppearanceRow
          icon={icon}
          color={color}
          onChange={(change) => {
            if (change.icon !== undefined) setIcon(change.icon);
            if (change.color !== undefined) setColor(change.color);
          }}
          disabled={disabled}
        />
      </PropertyList>
      {unavailable && <p className="px-8 text-small text-text-tertiary">{unavailable}</p>}
    </section>
  );
}

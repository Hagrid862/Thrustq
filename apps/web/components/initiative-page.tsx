'use client';

import { ColorDot } from '@lurtia/lurt';
import {
  isWorkspaceAdmin,
  labelColorSchema,
  nameSchema,
  type ParsedMutationArgs,
  type ProjectIcon,
  projectIconSchema,
  type SyncRow,
} from '@thrustq/shared';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { cx } from '../lib/cx';
import { toLocalInput } from '../lib/inbox/times';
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
import { INITIATIVE_STATUSES, initiativeStatusNames } from '../lib/initiative/status';
import { uuid7 } from '../lib/local-db/uuid7';
import { progressSentence } from '../lib/project/format';
import { routes } from '../lib/routes';
import { useQuery, useRow, useStoreStatus, useWorkspaceRole } from '../lib/store';
import { useConnectionGuard, useSyncEngine, useSyncIdentity, useSyncStatus } from '../lib/sync/provider';
import { toast } from '../lib/toast';
import { Appear, Fold } from './appear';
import { Button } from './button';
import { ConfirmDialog } from './confirm-dialog';
import { DateInput } from './date-input';
import { DropdownSelect, NONE } from './dropdown-select';
import { FavoriteButton } from './favorite-button';
import { Field } from './field';
import { FoldList } from './fold-list';
import { HealthBadge } from './health-badge';
import { Icon } from './icon';
import { InitiativeProjects } from './initiative-projects';
import { LazyCreateInitiativeDialog } from './lazy-create-initiative-dialog';
import { stateArrival } from './list-heading';
import { OwnerSelect } from './owner-select';
import { ProjectGlyph, projectIcons } from './project-icon';
import { PropertiesTile } from './properties-tile';
import { DescriptionSection, useSent } from './property-fields';
import { ShellContent } from './shell-content';
import { ShellHeader } from './shell-header';
import { ShellNotFound } from './shell-not-found';
import { ShellPlaceholder } from './shell-placeholder';
import { TextInput } from './text-input';
import { Timeline } from './timeline';
import { Updates } from './updates';

const TITLE = 'Initiative';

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
        title={
          <span className="flex min-w-0 items-baseline">
            <Link
              href={routes.initiatives(workspace)}
              className="shrink-0 rounded-xs text-text-tertiary outline-offset-2 hover:text-text-secondary"
            >
              Initiatives
            </Link>
            <span aria-hidden className="shrink-0 px-1.5 text-text-tertiary">
              /
            </span>
            {parent && (
              <>
                <Link
                  href={routes.initiative(workspace, parent.id)}
                  className="min-w-0 max-w-50 truncate rounded-xs text-text-tertiary outline-offset-2 hover:text-text-secondary max-md:hidden"
                >
                  {parent.name}
                </Link>
                <span aria-hidden className="shrink-0 px-1.5 text-text-tertiary max-md:hidden">
                  /
                </span>
              </>
            )}
            <span className="min-w-0 truncate">{initiative.name}</span>
          </span>
        }
        actions={
          <>
            <FavoriteButton kind="initiative" targetId={id} />
            <FollowInitiative initiativeId={id} userId={userId} />
            {(manages || initiative.creator_id === userId) && (
              <DeleteInitiative workspace={workspace} initiative={initiative} nested={children.length > 0} />
            )}
          </>
        }
      />
      <ShellContent>
        {/* As a project's overview: the text on the left, the properties in a tile at the right edge of the card, which
            stays in view while the page scrolls. Below 1024 px one column, with the tile above the text. */}
        <div
          className={cx(
            'grid grid-cols-[minmax(0,1fr)] content-start gap-y-6 lg:grid-cols-[minmax(0,1fr)_18.75rem] lg:grid-rows-[auto_1fr] lg:gap-x-4',
            stateArrival,
          )}
        >
          <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 px-4 pt-4 max-md:px-2">
            {health ? (
              <HealthBadge health={health} />
            ) : (
              <span className="text-small text-text-tertiary">No updates</span>
            )}
            <span className="text-small text-text-tertiary">{progressSentence(progress)}</span>
          </div>
          <Properties
            initiative={initiative}
            set={set}
            // Under 1024 px no wider than the text below it.
            className="self-start max-lg:max-w-190 lg:sticky lg:top-0 lg:col-start-2 lg:row-span-2 lg:row-start-1"
          />
          <div className="flex min-w-0 max-w-190 flex-col gap-8 px-4 pb-6 max-md:px-2">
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
            {/* The gap folds with it, so the column does not jump. */}
            <Fold outer="-mt-8" className="pt-8">
              {timeline.length > 0 && (
                <div className="flex flex-col gap-2">
                  <h2 className="text-section text-text-primary">Timeline</h2>
                  <Timeline workspace={workspace} sections={[{ key: id, projects: timeline }]} />
                </div>
              )}
            </Fold>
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
    <Button
      size="small"
      aria-disabled={unavailable ? true : undefined}
      title={unavailable ?? undefined}
      onClick={toggle}
    >
      {/* The new word fades in. */}
      <span key={String(subscribed)} className={stateArrival}>
        {subscribed ? 'Unsubscribe' : 'Subscribe'}
      </span>
    </Button>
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
  return (
    <section aria-labelledby="sub-initiatives-heading" className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <h2 id="sub-initiatives-heading" className="text-section text-text-primary">
          Sub-initiatives
        </h2>
        {!deepest && (
          <Button
            size="small"
            aria-haspopup="dialog"
            aria-disabled={unavailable ? true : undefined}
            onClick={() => {
              if (!unavailable) setCreating(true);
            }}
          >
            New sub-initiative
          </Button>
        )}
      </div>
      <Appear>
        {rows.length === 0 && (
          <div className="motion-fold">
            <p className="text-small text-text-tertiary">None yet.</p>
          </div>
        )}
      </Appear>
      {/* Out to the edge of the column, so the text of a row lines up with the heading and its hover fill has room. */}
      <FoldList className="-mx-2 my-0 list-none p-0" items={rows} keyOf={(row) => row.initiative.id}>
        {(row) => (
          <div className="flex min-h-menu-item flex-wrap items-center gap-x-3 gap-y-1 rounded-lg px-2 py-1 text-body motion-state hover:bg-surface-hover max-md:min-h-11">
            <span className="flex min-w-0 flex-1 basis-40 items-center gap-2">
              <ProjectGlyph project={row.initiative} />
              <Link
                href={routes.initiative(workspace, row.initiative.id)}
                className="min-w-0 truncate rounded-xs text-text-primary outline-offset-2 hover:underline"
              >
                {row.initiative.name}
              </Link>
            </span>
            <span className="text-small text-text-secondary max-md:hidden">
              {initiativeStatusNames[row.initiative.status]}
            </span>
            {row.health && <HealthBadge health={row.health} />}
            <span className="text-small text-text-tertiary tabular-nums">{progressSentence(row)}</span>
          </div>
        )}
      </FoldList>
      <LazyCreateInitiativeDialog
        open={creating}
        onOpenChange={setCreating}
        onCreated={(id) => router.push(routes.initiative(workspace, id))}
        parentId={initiativeId}
      />
    </section>
  );
}

function DeleteInitiative({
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
  const remove = async () => {
    const failure = await sendInitiativeMutation(engine, 'initiative.delete', { initiative_id: initiative.id });
    if (failure) {
      toast(failure);
      throw new Error(failure);
    }
    router.replace(routes.initiatives(workspace));
  };
  return (
    <ConfirmDialog
      title={`Delete ${initiative.name}?`}
      confirmLabel="Delete initiative"
      tone="danger"
      unavailable={unavailable ?? undefined}
      onConfirm={remove}
      trigger={
        <Button size="small" variant="danger-text">
          Delete
        </Button>
      }
    >
      Its updates are deleted with it. Its projects stay as they are.
      {nested && ' Its sub-initiatives move up a level.'} It can’t be brought back.
    </ConfirmDialog>
  );
}

function Properties({
  initiative,
  set,
  className,
}: {
  initiative: SyncRow<'initiative'>;
  set: (change: Change) => Promise<boolean>;
  className: string;
}) {
  const { unavailable } = useConnectionGuard();
  const disabled = Boolean(unavailable);
  const [status, setStatus] = useSent(initiative.status, (value) => set({ status: value }));
  const [ownerId, setOwner] = useSent(initiative.owner_id, (value) => set({ owner_id: value }));
  const [icon, setIcon] = useSent(initiative.icon, (value) => set({ icon: value as ProjectIcon | null }));
  const [color, setColor] = useSent(initiative.color, (value) => set({ color: value }));
  const [parentId, setParent] = useSent(initiative.parent_id, (value) => set({ parent_id: value }));
  const parents = useQuery(`initiative-parents:${initiative.id}`, (query) => selectParentChoices(query, initiative.id));

  return (
    <PropertiesTile headingId="initiative-properties-heading" note={unavailable} className={className}>
      <NameField value={initiative.name} disabled={disabled} save={(name) => set({ name })} />
      <Field label="Status">
        <DropdownSelect
          value={status}
          disabled={disabled}
          onValueChange={(value) => setStatus(value as typeof status)}
          options={INITIATIVE_STATUSES.map((value) => ({ value, label: initiativeStatusNames[value] }))}
        />
      </Field>
      <Field label="Owner">
        <OwnerSelect value={ownerId} disabled={disabled} onChange={setOwner} />
      </Field>
      <TargetDate value={initiative.target_date} disabled={disabled} save={(value) => set({ target_date: value })} />
      <Field label="Part of">
        <DropdownSelect
          value={parentId ?? NONE}
          disabled={disabled}
          onValueChange={(value) => setParent(value === NONE ? null : value)}
          options={[
            { value: NONE, label: 'No parent initiative' },
            ...parents.map((row) => ({ value: row.id, label: row.name })),
          ]}
        />
      </Field>
      <Field label="Icon">
        <DropdownSelect
          value={icon ?? NONE}
          disabled={disabled}
          onValueChange={(value) => setIcon(value === NONE ? null : value)}
          options={[
            { value: NONE, label: 'Default' },
            ...projectIconSchema.options.map((value) => ({
              value,
              label: projectIcons[value].name,
              leading: <Icon as={projectIcons[value].icon} />,
            })),
          ]}
        />
      </Field>
      <Field label="Color">
        <DropdownSelect
          value={color ?? NONE}
          disabled={disabled}
          onValueChange={(value) => setColor(value === NONE ? null : (value as typeof color))}
          options={[
            { value: NONE, label: 'Default' },
            ...labelColorSchema.options.map((value) => ({
              value,
              label: `${value.charAt(0).toUpperCase()}${value.slice(1)}`,
              leading: <ColorDot color={`var(--label-${value})`} />,
            })),
          ]}
        />
      </Field>
    </PropertiesTile>
  );
}

/**
 * The target date, typed or picked from a calendar. It is sent when it is picked, or when what was typed is left or
 * confirmed: half a date is never saved, and text that is no date gives way to the saved one, with a word about it.
 */
function TargetDate({
  value,
  disabled,
  save,
}: {
  value: string | null;
  disabled: boolean;
  save: (value: string | null) => Promise<boolean>;
}) {
  const [sent, send] = useSent(value, save);
  const input = useRef<HTMLInputElement>(null);
  const [year, month, day] = (sent ?? '').split('-').map(Number);
  return (
    <Field label="Target date">
      <DateInput
        ref={input}
        disabled={disabled}
        value={year && month && day ? new Date(year, month - 1, day) : null}
        onValueChange={(date) => {
          // `null` comes for an emptied field, and also for text that is no date: that one clears nothing.
          if (!date) {
            if (!input.current?.value.trim()) send(null);
            // With no date saved the field keeps the text and marks it itself.
            else if (sent) toast('Type the target date like "March 31, 2027".');
          } else if (date.getFullYear() < 1000) toast('Enter a full year for the target date.');
          else send(toLocalInput(date).slice(0, 10));
        }}
      />
    </Field>
  );
}

/** The name, sent when the field is left or Enter is pressed. A name the server wouldn't take is put back. */
function NameField({
  value,
  disabled,
  save,
}: {
  value: string;
  disabled: boolean;
  save: (name: string) => Promise<boolean>;
}) {
  const [sent, send] = useSent(value, save);
  const [typed, setTyped] = useState<string | null>(null);

  const commit = () => {
    if (typed === null || disabled) return;
    setTyped(null);
    const name = typed.trim();
    if (nameSchema.safeParse(name).success) send(name);
    else toast('Enter a name of 80 characters or fewer.');
  };

  return (
    <Field label="Name">
      <TextInput
        autoComplete="off"
        value={typed ?? sent}
        disabled={disabled}
        onChange={(event) => setTyped(event.target.value)}
        onKeyDown={(event) => {
          // Enter that accepts an input method's candidate is not the end of the name.
          if (event.key === 'Enter' && !event.nativeEvent.isComposing) commit();
        }}
        onBlur={commit}
      />
    </Field>
  );
}

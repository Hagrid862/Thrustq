'use client';

/**
 * The dialogs of documents (#710): move, version history and the deleted ones. Loaded when first opened, so no page
 * carries them.
 */
import { Dialog } from '@base-ui/react/dialog';
import {
  DOCUMENT_MAX_DEPTH,
  type DocumentTrash,
  type DocumentVersionContent,
  type DocumentVersions,
  documentDepth,
  type SyncRow,
} from '@thrustq/shared';
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { announce } from '../lib/announce';
import { cx } from '../lib/cx';
import { fetchDocumentTrash, fetchVersion, fetchVersions, type Loaded } from '../lib/document/api';
import {
  descendantIds,
  placeKey,
  placeOf,
  selectDocumentPlaces,
  selectPlaceDocuments,
} from '../lib/document/documents';
import { useDescriptionDraft } from '../lib/issue/use-description-draft';
import { useIssueMutate } from '../lib/issue/use-issue-mutation';
import { fullDate } from '../lib/list/format-date';
import { personLabel, useQuery } from '../lib/store';
import { useConnectionGuard, useSyncIdentity } from '../lib/sync/provider';
import { useNeedsConnectionText } from '../lib/sync/use-needs-connection-text';
import { toast } from '../lib/toast';
import { foldAway } from '../lib/writing-motion';
import { Appear } from './appear';
import { Button } from './button';
import { Delayed, useDelay } from './delayed';
import { DropdownSelect, NONE } from './dropdown-select';
import { Field } from './field';
import { MentionMarkdown } from './mention-markdown';
import { formDialog, scrimClass } from './overlay';

/** A dialog closes with its motion first and is taken away after: `close` starts it, the frame's `onClosed` ends it. */
export function useDialogExit() {
  const [open, setOpen] = useState(true);
  const close = useCallback(() => setOpen(false), []);
  return { open, close };
}

export function Frame({
  title,
  open,
  onClose,
  onClosed,
  children,
}: {
  title: string;
  open: boolean;
  onClose: () => void;
  onClosed: () => void;
  children: ReactNode;
}) {
  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => !next && onClose()}
      onOpenChangeComplete={(next) => !next && onClosed()}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className={scrimClass} />
        <Dialog.Popup aria-modal="true" className={cx(formDialog, 'flex flex-col gap-4 md:w-140')}>
          <Dialog.Title className="text-section text-text-primary">{title}</Dialog.Title>
          {children}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** What opens its room in a frame once it is there, instead of jumping in. Takes one child. */
const arrives = 'motion-reflow [--collapse-gap:--spacing(4)] [--reflow-slide:0px]';

const nameOf = (users: readonly SyncRow<'user'>[], id: string | null) => {
  const user = users.find((candidate) => candidate.id === id);
  return user ? personLabel(user) : 'Unknown member';
};

/** Reads something from the server, again for each `key`; nothing while there is none. */
function useLoaded<T>(load: () => Promise<Loaded<T>>, key: string | null): Loaded<T> | null {
  const [result, setResult] = useState<{ key: string; value: Loaded<T> } | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `key` says what is read; `load` is made anew each draw.
  useEffect(() => {
    if (key === null) return;
    let stopped = false;
    void load().then((value) => {
      if (!stopped) setResult({ key, value });
    });
    return () => {
      stopped = true;
    };
  }, [key]);
  return result?.key === key ? result.value : null;
}

/** Why something from the server can't be shown, or that it is on its way. */
function useWaitingText(result: Loaded<unknown> | null) {
  const needsConnection = useNeedsConnectionText();
  if (result === null) return 'Loading…';
  return !result.ok && result.offline ? needsConnection : 'Couldn’t load. Close this and try again.';
}

/** Its line, in the room it opens. A quick read never shows it, so the frame opens once, to what was read. */
function Waiting({ result }: { result: Loaded<unknown> | null }) {
  const text = useWaitingText(result);
  const slow = useDelay();
  return (
    <Appear>
      {!result?.ok && (result !== null || slow) && (
        <div className={arrives}>
          <p role="status" className="m-0 text-body text-text-secondary">
            {text}
          </p>
        </div>
      )}
    </Appear>
  );
}

/** Puts a document somewhere else, with everything under it. Online. */
export function MoveDocumentDialog({ document, onClose }: { document: SyncRow<'document'>; onClose: () => void }) {
  const userId = useSyncIdentity()?.userId ?? '';
  const mutate = useIssueMutate();
  const { online } = useConnectionGuard();
  const needsConnection = useNeedsConnectionText();
  const [place, setPlace] = useState(() => placeKey(placeOf(document)));
  const [parent, setParent] = useState(document.parent_id ?? '');
  const [pending, setPending] = useState(false);
  const { open, close } = useDialogExit();
  const places = useQuery(`move-places:${userId}`, (query) =>
    selectDocumentPlaces(query, userId).filter((option) => !option.archived),
  );
  const chosen = places.find((option) => option.key === place);
  const parents = useQuery(`move-parents:${document.id}:${place}`, (query) => {
    const option = selectDocumentPlaces(query, userId).find((candidate) => candidate.key === place);
    if (!option) return [];
    const under = descendantIds(query.rows('document'), document.id);
    // The levels that move: a parent they don't fit under is refused, so it isn't offered.
    const depthOf = (id: string) => documentDepth((above) => query.row('document', above), id);
    const height = 1 + Math.max(0, ...[...under].map((id) => depthOf(id) - depthOf(document.id)));
    return selectPlaceDocuments(query, option).filter(
      (node) =>
        node.document.id !== document.id &&
        !under.has(node.document.id) &&
        node.depth + 1 + height <= DOCUMENT_MAX_DEPTH,
    );
  });

  const move = async () => {
    if (!chosen || !online || pending) return;
    setPending(true);
    const handle = await mutate('document.move', {
      document_id: document.id,
      team_id: chosen.teamId,
      project_id: chosen.projectId,
      parent_id: parents.some((node) => node.document.id === parent) ? parent : null,
    });
    const outcome = await handle?.settled;
    // A refusal is told by the engine's own notice.
    if (outcome?.status === 'applied') toast('Document moved.');
    close();
  };

  return (
    <Frame title="Move document" open={open} onClose={close} onClosed={onClose}>
      <Field label="Place">
        <DropdownSelect
          value={place}
          onValueChange={(next) => {
            setPlace(next);
            setParent('');
          }}
          options={places.map((option) => ({ value: option.key, label: option.name }))}
          searchable={places.length > 10}
        />
      </Field>
      <Field label="Under">
        <DropdownSelect
          value={parent || NONE}
          onValueChange={(next) => setParent(next === NONE ? '' : next)}
          options={[
            { value: NONE, label: 'Nothing: at the top' },
            ...parents.map((node) => ({
              value: node.document.id,
              label: `${'— '.repeat(node.depth)}${node.document.title}`,
            })),
          ]}
          searchable={parents.length > 10}
        />
      </Field>
      <p className="m-0 text-small text-text-tertiary">
        {online ? 'Everything under the document moves with it.' : needsConnection}
      </p>
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={close}>
          Cancel
        </Button>
        <Button
          variant="primary"
          aria-disabled={!online || !chosen || pending || undefined}
          onClick={() => void move()}
        >
          Move
        </Button>
      </div>
    </Frame>
  );
}

/** The versions of a document, the newest first, with what one says and the button that brings it back. */
export function DocumentVersionsDialog({
  document,
  canEdit,
  onClose,
}: {
  document: SyncRow<'document'>;
  canEdit: boolean;
  onClose: () => void;
}) {
  const users = useQuery('document-version-users', (query) => query.rows('user'));
  const mutate = useIssueMutate();
  // A kept draft would be typed over what is restored: it is settled first.
  const draft = useDescriptionDraft(document.id);
  const versions = useLoaded<DocumentVersions>(() => fetchVersions(document.id), document.id);
  const [selected, setSelected] = useState<string | null>(null);
  const { open, close } = useDialogExit();

  const restore = async (version: DocumentVersionContent) => {
    if (version.title !== document.title) {
      await mutate('document.set_title', {
        document_id: document.id,
        title: version.title,
        base_title: document.title,
      });
    }
    if (version.content !== document.content) {
      await mutate('document.set_content', {
        document_id: document.id,
        content: version.content,
        base_version: document.content_version,
        new_version: true,
      });
    }
    announce('Version restored');
    close();
  };

  return (
    <Frame title="Version history" open={open} onClose={close} onClosed={onClose}>
      <Waiting result={versions} />
      <Appear>
        {versions?.ok && (
          <div className={arrives}>
            {/* Out to 12 px from the frame's edge, so a row's text stands under the title and its fill around it. */}
            <ul aria-label="Versions" className="-mx-3 flex list-none flex-col p-0">
              {versions.data.versions.map((version) => (
                <VersionRow
                  key={version.id}
                  documentId={document.id}
                  versionId={version.id}
                  date={fullDate(version.updatedAt)}
                  author={nameOf(users, version.authorId)}
                  open={selected === version.id}
                  onToggle={() => setSelected(selected === version.id ? null : version.id)}
                  restore={canEdit && !draft ? restore : undefined}
                />
              ))}
            </ul>
          </div>
        )}
      </Appear>
      <div className="flex justify-end">
        <Button variant="secondary" onClick={close}>
          Close
        </Button>
      </div>
    </Frame>
  );
}

type Restore = ((version: DocumentVersionContent) => Promise<void>) | undefined;

/** One version: the button that shows what it says, under it. */
function VersionRow({
  documentId,
  versionId,
  date,
  author,
  open,
  onToggle,
  restore,
}: {
  documentId: string;
  versionId: string;
  date: string;
  author: string;
  open: boolean;
  onToggle: () => void;
  restore: Restore;
}) {
  // Read when it is first opened, and kept: closing folds away what is there. One that failed is asked for again.
  const [opened, setOpened] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [was, setWas] = useState(open);
  const version = useLoaded<DocumentVersionContent>(
    () => fetchVersion(documentId, versionId),
    opened ? `${versionId}:${attempt}` : null,
  );
  const failed = useWaitingText(version);
  if (open !== was) {
    setWas(open);
    if (open) {
      setOpened(true);
      if (version && !version.ok) setAttempt(attempt + 1);
    }
  }
  const data = version?.ok ? version.data : null;
  const loading = open && version === null;

  return (
    <li className="flex flex-col">
      <button
        type="button"
        aria-expanded={open}
        onClick={onToggle}
        className="flex min-h-row items-center justify-between gap-2 rounded-lg px-3 text-left text-body text-text-primary -outline-offset-2 motion-state hover:bg-surface-overlay-hover max-md:min-h-11"
      >
        <span className="min-w-0 truncate">{date}</span>
        <span className="flex shrink-0 items-center gap-2 text-small text-text-tertiary">
          {loading && (
            <Delayed>
              <span aria-hidden>Loading…</span>
            </Delayed>
          )}
          {author}
        </span>
      </button>
      {/* What is inside a button is only its name, so it is said from outside. */}
      <span role="status" className="sr-only">
        {loading && <Delayed>Loading…</Delayed>}
      </span>
      <Appear>
        {/* It folds open once there is something to show. */}
        {open && !loading && (
          <div className="motion-fold">
            <div>
              <div className="my-1 flex flex-col gap-2 rounded-lg bg-row p-3 forced-colors:border">
                {data ? (
                  <>
                    <p className="m-0 text-body-medium text-text-primary">{data.title}</p>
                    <div className="max-h-80 overflow-y-auto">
                      <MentionMarkdown headingLevel={3} className="text-body text-text-primary">
                        {data.content}
                      </MentionMarkdown>
                    </div>
                    {restore && (
                      <Button size="small" className="self-start" onClick={() => void restore(data)}>
                        Restore this version
                      </Button>
                    )}
                  </>
                ) : (
                  <p role="status" className="m-0 text-body text-text-secondary">
                    {failed}
                  </p>
                )}
              </div>
            </div>
          </div>
        )}
      </Appear>
    </li>
  );
}

/** The deleted documents that can still be restored. Restoring needs a connection. */
export function DocumentTrashDialog({ onClose }: { onClose: () => void }) {
  const workspaceId = useSyncIdentity()?.workspaceId ?? '';
  const users = useQuery('document-trash-users', (query) => query.rows('user'));
  const mutate = useIssueMutate();
  const { online } = useConnectionGuard();
  const needsConnection = useNeedsConnectionText();
  const trash = useLoaded<DocumentTrash>(() => fetchDocumentTrash(workspaceId), workspaceId);
  const [last, setLast] = useState<string | null>(null);
  const [restored, setRestored] = useState<ReadonlySet<string>>(new Set());
  const { open, close } = useDialogExit();
  const items = trash?.ok ? trash.data.items.filter((item) => !restored.has(item.id)) : [];

  /** The ones being restored, until their row has folded away: a second press on one sends nothing. */
  const leaving = useRef(new Set<string>());
  const restore = async (id: string, title: string, row: HTMLElement | null) => {
    if (leaving.current.has(id)) return;
    leaving.current.add(id);
    const handle = await mutate('document.restore', { document_id: id });
    const outcome = await handle?.settled;
    if (outcome?.status !== 'applied') {
      leaving.current.delete(id);
      return;
    }
    announce(`${title} restored`);
    // Said in the dialog: a toast would lie over its "Close" on a phone.
    setLast(title);
    await foldAway(row);
    setRestored((current) => new Set([...current, id]));
  };

  return (
    <Frame title="Deleted documents" open={open} onClose={close} onClosed={onClose}>
      <p className="m-0 wrap-anywhere text-small text-text-tertiary">
        <span
          key={last}
          className={last ? 'transition-opacity duration-(--lurt-duration-base) starting:opacity-0' : ''}
        >
          {!online ? needsConnection : last ? `“${last}” restored.` : 'They can be restored for 30 days.'}
        </span>
      </p>
      <Waiting result={trash} />
      <Appear>
        {trash?.ok && items.length === 0 && (
          <div className={arrives}>
            <p className="m-0 text-body text-text-secondary">Nothing was deleted.</p>
          </div>
        )}
      </Appear>
      <Appear>
        {items.length > 0 && (
          <div className={arrives}>
            <ul aria-label="Deleted documents" className="m-0 flex list-none flex-col p-0">
              {items.map((item) => (
                <li key={item.id} className="flex min-h-11 items-center gap-2 py-0.5">
                  <div className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate text-body text-text-primary">{item.title}</span>
                    <span className="wrap-anywhere text-small text-text-tertiary">
                      {`Deleted by ${nameOf(users, item.deletedById)}, ${fullDate(item.deletedAt)}`}
                      {item.children > 0 && ` · with ${item.children} under it`}
                    </span>
                  </div>
                  <Button
                    variant="secondary"
                    size="small"
                    aria-label={`Restore ${item.title}`}
                    aria-disabled={!online || undefined}
                    onClick={(event) => online && void restore(item.id, item.title, event.currentTarget.closest('li'))}
                  >
                    Restore
                  </Button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </Appear>
      <div className="flex justify-end">
        <Button variant="secondary" onClick={close}>
          Close
        </Button>
      </div>
    </Frame>
  );
}

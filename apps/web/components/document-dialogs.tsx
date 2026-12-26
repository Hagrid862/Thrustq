'use client';

import { Dialog } from '@base-ui/react/dialog';
/**
 * The dialogs of documents (#710): move, version history and the deleted ones. Loaded when first opened, so no page
 * carries them.
 */
import { IconTrash } from '@tabler/icons-react';
import {
  DOCUMENT_MAX_DEPTH,
  type DocumentTrash,
  type DocumentVersionContent,
  type DocumentVersions,
  documentDepth,
  type SyncRow,
} from '@thrustq/shared';
import { type ReactNode, useEffect, useState } from 'react';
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
import { Button } from './button';
import { EmptyBody } from './empty-state';
import { Field } from './field';
import { MentionMarkdown } from './mention-markdown';
import { levelThree, modalMotion, scrimClass } from './overlay';
import { Select } from './select';

export function Frame({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return (
    <Dialog.Root open onOpenChange={(next) => !next && onClose()}>
      <Dialog.Portal>
        <Dialog.Backdrop className={scrimClass} />
        <Dialog.Popup
          aria-modal="true"
          className={cx(
            levelThree,
            modalMotion,
            'fixed top-1/2 left-1/2 z-50 flex w-560 max-w-[calc(100vw-var(--space-16))] -translate-1/2 flex-col gap-16 rounded-12 p-16',
            'max-h-[calc(100dvh-var(--space-16))] overflow-y-auto wrap-anywhere',
          )}
        >
          <Dialog.Title className="text-section text-text-primary">{title}</Dialog.Title>
          {children}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

const nameOf = (users: readonly SyncRow<'user'>[], id: string | null) => {
  const user = users.find((candidate) => candidate.id === id);
  return user ? personLabel(user) : 'Unknown member';
};

/** Reads something from the server, again for each `key`. */
function useLoaded<T>(load: () => Promise<Loaded<T>>, key: string): Loaded<T> | null {
  const [result, setResult] = useState<{ key: string; value: Loaded<T> } | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `key` says what is read; `load` is made anew each draw.
  useEffect(() => {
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

function Waiting({ result }: { result: Loaded<unknown> | null }) {
  const needsConnection = useNeedsConnectionText();
  if (result?.ok) return null;
  return (
    <p role="status" className="m-0 text-body text-text-secondary">
      {result === null ? 'Loading…' : result.offline ? needsConnection : 'Couldn’t load. Close this and try again.'}
    </p>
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
    onClose();
  };

  return (
    <Frame title="Move document" onClose={onClose}>
      <Field label="Place">
        <Select
          value={place}
          onChange={(event) => {
            setPlace(event.target.value);
            setParent('');
          }}
        >
          {places.map((option) => (
            <option key={option.key} value={option.key}>
              {option.name}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Under">
        <Select value={parent} onChange={(event) => setParent(event.target.value)}>
          <option value="">Nothing: at the top</option>
          {parents.map((node) => (
            <option key={node.document.id} value={node.document.id}>
              {`${'— '.repeat(node.depth)}${node.document.title}`}
            </option>
          ))}
        </Select>
      </Field>
      <p className="m-0 text-small text-text-tertiary">
        {online ? 'Everything under the document moves with it.' : needsConnection}
      </p>
      <div className="flex justify-end gap-8">
        <Button variant="secondary" onClick={onClose}>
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
    onClose();
  };

  return (
    <Frame title="Version history" onClose={onClose}>
      <Waiting result={versions} />
      {versions?.ok && (
        <ul aria-label="Versions" className="m-0 flex list-none flex-col p-0">
          {versions.data.versions.map((version) => (
            <li key={version.id} className="flex flex-col">
              <button
                type="button"
                aria-expanded={selected === version.id}
                onClick={() => setSelected(selected === version.id ? null : version.id)}
                className="-mx-8 flex min-h-row items-center justify-between gap-8 rounded-8 px-8 text-left text-body text-text-primary hover:bg-surface-overlay-hover max-md:min-h-44"
              >
                <span className="min-w-0 truncate">{fullDate(version.updatedAt)}</span>
                <span className="shrink-0 text-small text-text-tertiary">{nameOf(users, version.authorId)}</span>
              </button>
              {selected === version.id && (
                <VersionText
                  documentId={document.id}
                  versionId={version.id}
                  restore={canEdit && !draft ? restore : undefined}
                />
              )}
            </li>
          ))}
        </ul>
      )}
      <div className="flex justify-end">
        <Button variant="secondary" onClick={onClose}>
          Close
        </Button>
      </div>
    </Frame>
  );
}

function VersionText({
  documentId,
  versionId,
  restore,
}: {
  documentId: string;
  versionId: string;
  restore: ((version: DocumentVersionContent) => Promise<void>) | undefined;
}) {
  const version = useLoaded<DocumentVersionContent>(() => fetchVersion(documentId, versionId), versionId);
  if (!version?.ok) return <Waiting result={version} />;
  return (
    <div className="mb-8 flex flex-col gap-8 rounded-12 border border-transparent p-12 shadow-card">
      <p className="m-0 text-body-medium text-text-primary">{version.data.title}</p>
      <div className="max-h-320 overflow-y-auto">
        <MentionMarkdown headingLevel={3} className="text-body text-text-primary">
          {version.data.content}
        </MentionMarkdown>
      </div>
      {restore && (
        <Button variant="secondary" size="small" className="self-start" onClick={() => void restore(version.data)}>
          Restore this version
        </Button>
      )}
    </div>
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
  const [restored, setRestored] = useState<ReadonlySet<string>>(new Set());
  const items = trash?.ok ? trash.data.items.filter((item) => !restored.has(item.id)) : [];

  const restore = async (id: string, title: string) => {
    const handle = await mutate('document.restore', { document_id: id });
    const outcome = await handle?.settled;
    if (outcome?.status !== 'applied') return;
    announce(`${title} restored`);
    toast(`“${title}” restored.`);
    setRestored((current) => new Set([...current, id]));
  };

  return (
    <Frame title="Deleted documents" onClose={onClose}>
      <p className="m-0 text-small text-text-tertiary">
        {online ? 'They can be restored for 30 days.' : needsConnection}
      </p>
      <Waiting result={trash} />
      {trash?.ok && items.length === 0 && (
        <EmptyBody icon={IconTrash} sentence="Nothing was deleted." className="py-24" />
      )}
      {items.length > 0 && (
        <ul aria-label="Deleted documents" className="m-0 flex list-none flex-col gap-4 p-0">
          {items.map((item) => (
            <li key={item.id} className="flex min-h-44 items-center gap-8">
              <div className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-body text-text-primary">{item.title}</span>
                <span className="text-small text-text-tertiary">
                  {`Deleted by ${nameOf(users, item.deletedById)}, ${fullDate(item.deletedAt)}`}
                  {item.children > 0 && ` · with ${item.children} under it`}
                </span>
              </div>
              <Button
                variant="secondary"
                size="small"
                aria-label={`Restore ${item.title}`}
                aria-disabled={!online || undefined}
                onClick={() => online && void restore(item.id, item.title)}
              >
                Restore
              </Button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex justify-end">
        <Button variant="secondary" onClick={onClose}>
          Close
        </Button>
      </div>
    </Frame>
  );
}

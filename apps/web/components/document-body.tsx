'use client';

import {
  IconBell,
  IconBellOff,
  IconDots,
  IconDownload,
  IconFilePlus,
  IconFolderSymlink,
  IconHistory,
  IconLink,
  IconTemplate,
  IconTrash,
} from '@tabler/icons-react';
import { DOCUMENT_MAX_DEPTH, type SyncRow } from '@thrustq/shared';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useState } from 'react';
import { useAttach } from '../lib/attachment/use-attach';
import { useDocumentMentionPeople } from '../lib/comment/use-subject';
import { cx } from '../lib/cx';
import {
  descendantIds,
  placeOf,
  selectAncestors,
  selectDocumentArchived,
  selectPlaceName,
  selectSubDocuments,
} from '../lib/document/documents';
import { downloadMarkdown } from '../lib/document/download';
import { selectDocumentSubscribed, sendDocumentChange } from '../lib/document/templates';
import { useCreateDocument } from '../lib/document/use-document';
import { copyWithToast } from '../lib/issue/copy';
import { useIssueMutate } from '../lib/issue/use-issue-mutation';
import { useRelativeTime } from '../lib/issue/use-now';
import { routes } from '../lib/routes';
import { useCommentAuthor, useQuery } from '../lib/store';
import { useConnectionGuard, useSyncEngine, useSyncIdentity } from '../lib/sync/provider';
import { useNeedsConnectionText } from '../lib/sync/use-needs-connection-text';
import { useNotReady } from '../lib/sync/use-not-ready';
import { toast } from '../lib/toast';
import { useDocumentTitle } from '../lib/use-document-title';
import { Appear } from './appear';
import { ConfirmDialog } from './confirm-dialog';
import { DocumentComments } from './document-comments';
import { DocumentIconPicker } from './document-icon-picker';
import { DocumentRows } from './document-rows';
import { EditableTitle } from './editable-title';
import { FavoriteButton } from './favorite-button';
import { IconButton } from './icon-button';
import { TextConflict } from './issue-description-conflict';
import { DropdownMenu, type MenuItems } from './menu';
import { OwnDocumentReactions } from './reactions';
import { SavedMarkdown } from './saved-markdown';
import { ShellContent } from './shell-content';
import { ShellHeader } from './shell-header';

const MoveDocumentDialog = dynamic(() => import('./document-dialogs').then((module) => module.MoveDocumentDialog), {
  ssr: false,
});
const DocumentVersionsDialog = dynamic(
  () => import('./document-dialogs').then((module) => module.DocumentVersionsDialog),
  { ssr: false },
);

const TemplateStarter = dynamic(() => import('./document-templates').then((module) => module.TemplateStarter), {
  ssr: false,
});
const SaveTemplateDialog = dynamic(() => import('./document-templates').then((module) => module.SaveTemplateDialog), {
  ssr: false,
});

/** A crumb of the breadcrumb that is a link. */
const crumb = 'rounded-xs motion-state hover:text-text-primary';

const WORDS = { name: 'Text', placeholder: 'Start writing…', edit: 'Edit text' };

/**
 * The text, comments and actions of one document: what draws Markdown, so it is loaded with the page's data and not
 * with its first load (#609).
 */
export function DocumentBody({ workspace, document }: { workspace: string; document: SyncRow<'document'> }) {
  const router = useRouter();
  const userId = useSyncIdentity()?.userId;
  const { canEdit: connected, online, unavailable } = useConnectionGuard();
  const mutate = useIssueMutate();
  const create = useCreateDocument();
  const needsConnection = useNeedsConnectionText();
  const id = document.id;
  const archived = useQuery(`document-archived:${id}`, (query) => selectDocumentArchived(query, id));
  const canEdit = connected && !archived;
  const ancestors = useQuery(`document-ancestors:${id}`, (query) => selectAncestors(query, id));
  const children = useQuery(`document-children:${id}`, (query) => selectSubDocuments(query, id));
  const below = useQuery(`document-below:${id}`, (query) => descendantIds(query.rows('document'), id).size);
  const place = useQuery(`document-place-name:${id}`, (query) => {
    const row = query.row('document', id);
    return row ? selectPlaceName(query, placeOf(row)) : '';
  });
  const editor = useCommentAuthor(document.updated_by);
  const edited = useRelativeTime(document.updated_at);
  const mentionPeople = useDocumentMentionPeople(id);
  const attach = useAttach({ documentId: id });
  const textNotReady = useNotReady(archived, 'Text');
  const titleNotReady = useNotReady(archived, 'Title');
  const [dialog, setDialog] = useState<'move' | 'versions' | 'template' | 'delete' | null>(null);
  // The templates are asked for only by a document that was empty, and stay drawn so they can fold away once used.
  const starting = canEdit && document.content === '';
  const [starter, setStarter] = useState(starting);
  if (starting && !starter) setStarter(true);
  const engine = useSyncEngine();
  const subscribed = useQuery(`document-subscribed:${userId}:${id}`, (query) =>
    selectDocumentSubscribed(query, userId ?? '', id),
  );
  const close = () => setDialog(null);
  useDocumentTitle(`${document.title} · Thrustq`);

  const save = useCallback(
    (content: string, base: number, over: string) =>
      mutate('document.set_content', { document_id: id, content, base_version: base }, undefined, { over }),
    [id, mutate],
  );

  const addChild = async () => {
    const child = await create(placeOf(document), id);
    if (child) router.push(routes.document(workspace, child));
  };

  const remove = async () => {
    const handle = await mutate('document.delete', { document_id: id }, 'Document deleted');
    if (handle) router.push(routes.documents(workspace));
  };

  const follow = async () => {
    const name = subscribed ? 'document.unsubscribe' : 'document.subscribe';
    const problem = await sendDocumentChange(engine, name, { document_id: id });
    toast(problem ?? (subscribed ? 'Unsubscribed.' : 'Subscribed.'));
  };

  const why = archived ? 'This project is archived.' : unavailable;
  const blocked = { disabled: !canEdit, disabledReason: why };
  const deepest = ancestors.length + 1 >= DOCUMENT_MAX_DEPTH;
  const items: MenuItems = [
    {
      id: 'child',
      label: 'New sub-document',
      icon: IconFilePlus,
      disabled: !canEdit || deepest,
      disabledReason: canEdit ? `Documents nest ${DOCUMENT_MAX_DEPTH} levels at most.` : why,
      onSelect: () => void addChild(),
    },
    { id: 'move', label: 'Move…', icon: IconFolderSymlink, ...blocked, onSelect: () => setDialog('move') },
    {
      id: 'link',
      label: 'Copy link',
      icon: IconLink,
      onSelect: () => void copyWithToast(`${window.location.origin}${routes.document(workspace, id)}`, 'Link copied'),
    },
    {
      id: 'download',
      label: 'Download as Markdown',
      icon: IconDownload,
      onSelect: () => downloadMarkdown(document.title, document.content),
    },
    { id: 'versions', label: 'Version history…', icon: IconHistory, onSelect: () => setDialog('versions') },
    {
      id: 'follow',
      label: subscribed ? 'Unsubscribe' : 'Subscribe',
      icon: subscribed ? IconBellOff : IconBell,
      disabled: !online,
      disabledReason: needsConnection,
      onSelect: () => void follow(),
    },
    {
      id: 'template',
      label: 'Save as template…',
      icon: IconTemplate,
      disabled: !online,
      disabledReason: needsConnection,
      onSelect: () => setDialog('template'),
    },
    {
      id: 'delete',
      label: 'Delete…',
      icon: IconTrash,
      tone: 'danger',
      ...blocked,
      onSelect: () => setDialog('delete'),
    },
  ];

  return (
    <>
      <ShellHeader
        breadcrumb={
          <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-2 text-body text-text-secondary">
            <Link href={routes.documents(workspace)} className={cx(crumb, 'shrink-0')}>
              Documents
            </Link>
            <span aria-hidden>/</span>
            {ancestors.map((above) => (
              <span key={above.id} className="flex min-w-0 items-center gap-2 max-md:hidden">
                <Link href={routes.document(workspace, above.id)} className={cx(crumb, 'truncate')}>
                  {above.title}
                </Link>
                <span aria-hidden>/</span>
              </span>
            ))}
            <span aria-current="page" className="min-w-0 truncate text-text-primary">
              {document.title}
            </span>
          </nav>
        }
        actions={
          <>
            <FavoriteButton kind="document" targetId={id} />
            <DropdownMenu
              label="Document actions"
              align="end"
              items={items}
              trigger={
                <IconButton icon={IconDots} label="Document actions" aria-haspopup="menu" className="max-md:size-11" />
              }
            />
          </>
        }
      />
      <ShellContent>
        <div className="mx-auto flex w-full max-w-200 flex-col gap-4 px-4 py-6 max-md:px-2">
          {/* The 20 px glyph in its round button stands over the first letter of the title. */}
          <div className="flex pl-0.5">
            <DocumentIconPicker document={document} canEdit={canEdit} />
          </div>
          <EditableTitle
            title={document.title}
            placeholder="Document title"
            canEdit={canEdit}
            notReady={titleNotReady}
            save={(title, over) => void mutate('document.set_title', { document_id: id, title, base_title: over })}
          />
          <p className="m-0 px-2 text-small text-text-tertiary">
            {`In ${place} · edited ${edited} by ${editor?.name ?? 'Unknown member'}`}
            {archived && ' · This project is archived.'}
          </p>
          {starter && <TemplateStarter document={document} show={starting} />}
          <SavedMarkdown
            id={id}
            value={document.content}
            version={document.content_version}
            canEdit={canEdit}
            notReady={textNotReady}
            save={save}
            conflict={(draft) => (
              <TextConflict
                id={id}
                editor={document.updated_by === userId ? null : (editor?.name ?? null)}
                subject="document"
                current={document.content}
                currentVersion={document.content_version}
                draft={draft}
                canEdit={canEdit}
              />
            )}
            attach={attach}
            mentionPeople={mentionPeople}
            words={WORDS}
            footer={<OwnDocumentReactions document={document} open={!archived} />}
          />
          <Appear>
            {children.length > 0 && (
              <div className="motion-reflow [--collapse-gap:--spacing(4)]">
                <section aria-label="Sub-documents" className="flex flex-col gap-1">
                  <h2 className="px-2 text-section text-text-primary">Sub-documents</h2>
                  <DocumentRows
                    workspace={workspace}
                    label="Sub-documents"
                    nodes={children.map((child) => ({ document: child, depth: 0 }))}
                  />
                </section>
              </div>
            )}
          </Appear>
          {/* The heading and the composer's edge keep to the text's column. */}
          <div className="px-2">
            <DocumentComments documentId={id} open={!archived} />
          </div>
        </div>
      </ShellContent>
      {dialog === 'move' && <MoveDocumentDialog document={document} onClose={close} />}
      {dialog === 'template' && <SaveTemplateDialog document={document} onClose={close} />}
      {dialog === 'versions' && <DocumentVersionsDialog document={document} canEdit={canEdit} onClose={close} />}
      {/* Always drawn, so it closes with its motion. */}
      <ConfirmDialog
        tone="danger"
        open={dialog === 'delete'}
        onOpenChange={(next) => !next && close()}
        title={`Delete “${document.title}”?`}
        confirmLabel="Delete document"
        onConfirm={remove}
      >
        {below > 0
          ? `It and the ${below === 1 ? 'document' : `${below} documents`} under it are deleted. You can restore them for 30 days.`
          : 'You can restore it for 30 days.'}
      </ConfirmDialog>
    </>
  );
}

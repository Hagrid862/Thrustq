'use client';

/**
 * Document templates (#810): starting an empty document from one, saving a document as one, and the list to change and
 * delete them. Loaded when first needed, so no page carries it.
 */
import { Presence } from '@lurtia/lurt';
import {
  ISSUE_TITLE_MAX_LENGTH,
  isWorkspaceAdmin,
  MARKDOWN_MAX_LENGTH,
  NAME_MAX_LENGTH,
  projectIconSchema,
  type SyncRow,
} from '@thrustq/shared';
import { type FormEvent, useRef, useState } from 'react';
import { cx } from '../lib/cx';
import { UNTITLED } from '../lib/document/documents';
import {
  type DocumentTemplateGroup,
  selectDocumentTeam,
  selectDocumentTemplateGroups,
  selectUsableDocumentTemplates,
  sendDocumentChange,
} from '../lib/document/templates';
import { useIssueMutate } from '../lib/issue/use-issue-mutation';
import { uuid7 } from '../lib/local-db/uuid7';
import { useQuery, useWorkspaceRole } from '../lib/store';
import { useConnectionGuard, useSyncEngine, useSyncIdentity } from '../lib/sync/provider';
import { useNeedsConnectionText } from '../lib/sync/use-needs-connection-text';
import { toast } from '../lib/toast';
import { foldAway, useFadeBack } from '../lib/writing-motion';
import { Button } from './button';
import { Frame, useDialogExit } from './document-dialogs';
import { Field } from './field';
import { Select } from './select';
import { TextInput } from './text-input';
import { Textarea } from './textarea';

/**
 * Buttons that fill an empty document from a template. Nothing where there is none to use. They fold in once their
 * code is here, and away once the document has text (`show`).
 */
export function TemplateStarter({ document, show }: { document: SyncRow<'document'>; show: boolean }) {
  const id = document.id;
  const templates = useQuery(`document-usable-templates:${id}`, (query) => selectUsableDocumentTemplates(query, id));
  const mutate = useIssueMutate();
  const start = async (template: SyncRow<'document_template'>) => {
    await mutate('document.set_content', {
      document_id: id,
      content: template.content,
      base_version: document.content_version,
    });
    if (document.title === UNTITLED && template.title !== UNTITLED) {
      await mutate('document.set_title', { document_id: id, title: template.title, base_title: document.title });
    }
    const icon = projectIconSchema.safeParse(template.icon).data;
    // Only what the template has: a key left out keeps what the document has.
    if (icon || template.color) {
      await mutate('document.set_appearance', {
        document_id: id,
        ...(icon && { icon }),
        ...(template.color && { color: template.color }),
      });
    }
  };

  return (
    <Presence appear present={show && templates.length > 0}>
      <div className="motion-reflow [--collapse-gap:--spacing(4)]">
        <fieldset className="m-0 flex flex-wrap items-center gap-2 border-0 p-0 px-2">
          <legend className="sr-only">Start from a template</legend>
          <span aria-hidden className="text-small text-text-tertiary max-md:w-full">
            Start from a template:
          </span>
          {templates.map((template) => (
            <Button key={template.id} size="small" onClick={() => void start(template)}>
              {template.name}
            </Button>
          ))}
        </fieldset>
      </div>
    </Presence>
  );
}

/** Keeps the document's title, text and icon as a new template. */
export function SaveTemplateDialog({ document, onClose }: { document: SyncRow<'document'>; onClose: () => void }) {
  const userId = useSyncIdentity()?.userId ?? null;
  const admin = isWorkspaceAdmin(useWorkspaceRole(userId));
  const team = useQuery(`document-template-team:${document.id}`, (query) => selectDocumentTeam(query, document.id));
  const engine = useSyncEngine();
  const { online } = useConnectionGuard();
  const needsConnection = useNeedsConnectionText();
  const places = [
    ...(team ? [{ value: team.id, name: team.name }] : []),
    ...(admin ? [{ value: '', name: 'The whole workspace' }] : []),
  ];
  const [name, setName] = useState(document.title.slice(0, NAME_MAX_LENGTH));
  const [chosen, setChosen] = useState<string | null>(null);
  const place = places.find((option) => option.value === chosen) ?? places[0];
  const [pending, setPending] = useState(false);
  const { open, close } = useDialogExit();

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (!online || pending || !place || name.trim() === '') return;
    setPending(true);
    const problem = await sendDocumentChange(engine, 'document_template.create', {
      id: uuid7(),
      team_id: place.value === '' ? null : place.value,
      name: name.trim(),
      title: document.title,
      content: document.content,
      icon: projectIconSchema.safeParse(document.icon).data ?? null,
      color: document.color,
    });
    setPending(false);
    toast(problem ?? 'Template saved.');
    if (problem === null) close();
  };

  return (
    <Frame title="Save as template" open={open} onClose={close} onClosed={onClose}>
      {places.length === 0 ? (
        <p className="m-0 text-body text-text-secondary">
          Only owners and admins can add a template for the whole workspace.
        </p>
      ) : (
        <form onSubmit={(event) => void save(event)} className="flex flex-col gap-4">
          <Field label="Name">
            <TextInput value={name} maxLength={NAME_MAX_LENGTH} onChange={(event) => setName(event.target.value)} />
          </Field>
          <Field label="For">
            <Select value={place?.value ?? ''} onChange={(event) => setChosen(event.target.value)}>
              {places.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.name}
                </option>
              ))}
            </Select>
          </Field>
          {!online && <p className="m-0 text-small text-text-tertiary">{needsConnection}</p>}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={close}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" aria-disabled={!online || pending || undefined}>
              Save template
            </Button>
          </div>
        </form>
      )}
    </Frame>
  );
}

/** What takes the place of a row's buttons fades in. */
const swapped = 'transition-opacity duration-(--lurt-duration-base) starting:opacity-0';

/** The templates of the workspace and of the person's teams: change or delete them. */
export function DocumentTemplatesDialog({ onClose }: { onClose: () => void }) {
  const userId = useSyncIdentity()?.userId ?? null;
  const admin = isWorkspaceAdmin(useWorkspaceRole(userId));
  const groups = useQuery('document-template-groups', selectDocumentTemplateGroups);
  const engine = useSyncEngine();
  const { online } = useConnectionGuard();
  const needsConnection = useNeedsConnectionText();
  const [editing, setEditing] = useState<SyncRow<'document_template'> | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const { open, close } = useDialogExit();
  // The list fades back in after the form, not when the dialog opens with it.
  const back = useFadeBack(editing !== null);
  /** The rows on their way out: a second press on one sends nothing. */
  const leaving = useRef(new Set<string>());

  const remove = async (id: string, row: HTMLElement | null) => {
    if (leaving.current.has(id)) return;
    leaving.current.add(id);
    // The row keeps what was pressed while it folds.
    const unfold = await foldAway(row);
    const problem = await sendDocumentChange(engine, 'document_template.delete', { template_id: id });
    leaving.current.delete(id);
    setDeleting((current) => (current === id ? null : current));
    if (!problem) return;
    unfold();
    toast(problem);
  };

  const row = (group: DocumentTemplateGroup, template: SyncRow<'document_template'>) => (
    <li key={template.id} className="flex min-h-11 items-center gap-2">
      <span className="min-w-0 flex-1 truncate text-body text-text-primary">{template.name}</span>
      {(admin || group.teamId !== null) &&
        (deleting === template.id ? (
          <>
            <Button
              size="small"
              variant="danger"
              // The name stands beside it, and a long one in the button would push "Keep" out of the dialog.
              aria-label={`Delete “${template.name}”`}
              className={swapped}
              onClick={(event) => void remove(template.id, event.currentTarget.closest('li'))}
            >
              Delete
            </Button>
            <Button size="small" variant="secondary" className={swapped} onClick={() => setDeleting(null)}>
              Keep
            </Button>
          </>
        ) : (
          <>
            <Button
              size="small"
              variant="text"
              aria-label={`Edit ${template.name}`}
              aria-disabled={online ? undefined : true}
              onClick={() => online && setEditing(template)}
            >
              Edit
            </Button>
            <Button
              size="small"
              variant="text"
              aria-label={`Delete ${template.name}`}
              aria-disabled={online ? undefined : true}
              onClick={() => online && setDeleting(template.id)}
            >
              Delete
            </Button>
          </>
        ))}
    </li>
  );

  return (
    <Frame title={editing ? 'Edit template' : 'Document templates'} open={open} onClose={close} onClosed={onClose}>
      {editing ? (
        <div className="transition-opacity duration-(--lurt-duration-base) starting:opacity-0">
          <EditTemplate template={editing} onDone={() => setEditing(null)} />
        </div>
      ) : (
        <div className={cx('flex flex-col gap-4', back)}>
          {!online && <p className="m-0 text-small text-text-tertiary">{needsConnection}</p>}
          {groups.length === 0 && (
            <p className="m-0 text-body text-text-secondary">
              No templates yet. Open a document and choose “Save as template…”.
            </p>
          )}
          {groups.map((group) => (
            <section key={group.teamId ?? ''} aria-label={group.name} className="flex flex-col">
              <h3 className="m-0 text-body-medium text-text-primary">{group.name}</h3>
              <ul aria-label={`${group.name} templates`} className="m-0 flex list-none flex-col p-0">
                {group.templates.map((template) => row(group, template))}
              </ul>
            </section>
          ))}
          <div className="flex justify-end">
            <Button variant="secondary" onClick={close}>
              Close
            </Button>
          </div>
        </div>
      )}
    </Frame>
  );
}

function EditTemplate({ template, onDone }: { template: SyncRow<'document_template'>; onDone: () => void }) {
  const engine = useSyncEngine();
  const { online } = useConnectionGuard();
  const needsConnection = useNeedsConnectionText();
  const [name, setName] = useState(template.name);
  const [title, setTitle] = useState(template.title);
  const [content, setContent] = useState(template.content);
  const [pending, setPending] = useState(false);

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (!online || pending || name.trim() === '' || title.trim() === '') return;
    setPending(true);
    const problem = await sendDocumentChange(engine, 'document_template.update', {
      template_id: template.id,
      name: name.trim(),
      title: title.trim(),
      content,
      icon: projectIconSchema.safeParse(template.icon).data ?? null,
      color: template.color,
    });
    setPending(false);
    if (problem) toast(problem);
    else onDone();
  };

  return (
    <form onSubmit={(event) => void save(event)} className="flex flex-col gap-4">
      <Field label="Name">
        <TextInput value={name} maxLength={NAME_MAX_LENGTH} onChange={(event) => setName(event.target.value)} />
      </Field>
      <Field label="Document title">
        <TextInput
          value={title}
          maxLength={ISSUE_TITLE_MAX_LENGTH}
          onChange={(event) => setTitle(event.target.value)}
        />
      </Field>
      <Field label="Text" hint="Markdown">
        <Textarea
          rows={10}
          value={content}
          maxLength={MARKDOWN_MAX_LENGTH}
          onChange={(event) => setContent(event.target.value)}
        />
      </Field>
      {!online && <p className="m-0 text-small text-text-tertiary">{needsConnection}</p>}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="secondary" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" aria-disabled={!online || pending || undefined}>
          Save
        </Button>
      </div>
    </form>
  );
}

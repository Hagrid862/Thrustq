'use client';

import { IconClockHour4, IconFilterOff, IconPlus, IconSearch, IconSearchOff, IconX } from '@tabler/icons-react';
import { hasIssueNumber } from '@thrustq/shared';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { type KeyboardEvent, type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { cx } from '../lib/cx';
import { type DocumentHit, searchDocuments } from '../lib/document/documents';
import { filtersKey } from '../lib/filters/model';
import { useFiltersPanel } from '../lib/filters/use-filters-panel';
import { useIssueFilters } from '../lib/filters/use-issue-filters';
import { restoreLostFocus } from '../lib/focus';
import type { IssueHit } from '../lib/issue/search';
import { listDate } from '../lib/list/format-date';
import { myIssuesViewState } from '../lib/list/view-state';
import { routes } from '../lib/routes';
import {
  addRecentSearch,
  clearRecentSearches,
  type RecentOwner,
  removeRecentSearch,
  useRecentSearches,
} from '../lib/search/recent';
import { type ProjectHit, SEARCH_PAGE_SIZE, useSearchResults } from '../lib/search/results';
import { useQuery, useStoreStatus } from '../lib/store';
import { useSyncIdentity, useSyncStatus } from '../lib/sync/provider';
import { usePhone } from '../lib/use-phone';
import { Button } from './button';
import { useCreateIssue } from './create-issue-provider';
import { DocumentGlyph } from './document-glyph';
import { EmptyBody } from './empty-state';
import { FilterBar } from './filter-bar';
import { FilterToggle } from './filter-toggle';
import { FiltersLayout, FiltersPanel } from './filters-panel';
import { HighlightedText } from './highlighted-text';
import { Icon } from './icon';
import { IconButton } from './icon-button';
import { IssueStatusIcon } from './issue-status-icon';
import { ListStateBody } from './list-state-body';
import { PriorityIcon } from './priority-icon';
import { ProjectGlyph } from './project-icon';
import { ShellContent } from './shell-content';
import { ShellHeader } from './shell-header';
import { TextInput } from './text-input';

/** The panel offers the values of every issue the person sees. */
const EVERYTHING = { everything: true } as const;
/** The address parameter of the words. */
const TEXT_PARAM = 'q';
/** How long typing has to pause before the words go into the address: browsers limit how often it may change. */
const ADDRESS_DELAY_MS = 300;

/**
 * The words being searched for, kept in the address (`?q=`), so a reload, a shared link and the back button bring the
 * search back. An address that changes from outside (a recent search in the command menu) changes the words.
 */
function useSearchText(): [string, (text: string) => void, () => void] {
  const inAddress = useSearchParams().get(TEXT_PARAM) ?? '';
  const [text, setText] = useState(inAddress);
  const written = useRef(inAddress);

  useEffect(() => {
    if (inAddress === written.current) return;
    written.current = inAddress;
    setText(inAddress);
  }, [inAddress]);

  const write = useCallback((next: string) => {
    if (next === written.current) return;
    const { pathname, search, hash } = window.location;
    const params = new URLSearchParams(search);
    if (next) params.set(TEXT_PARAM, next);
    else params.delete(TEXT_PARAM);
    written.current = next;
    const query = params.toString();
    window.history.replaceState(null, '', `${pathname}${query ? `?${query}` : ''}${hash}`);
  }, []);

  useEffect(() => {
    if (text === written.current) return;
    const timer = setTimeout(() => write(text), ADDRESS_DELAY_MS);
    return () => clearTimeout(timer);
  }, [text, write]);

  // Before leaving for a result, so that "Back" finds the words as they were typed.
  return [text, setText, () => write(text)];
}

/** How many documents the page lists: more, and the person types on. */
const DOCUMENT_LIMIT = 10;

/**
 * A result has the anatomy of an issue list's row (`list/issue-row`): priority (or the project's or document's glyph),
 * the ID (an issue's key, a project's prefix, empty for a document), the status, the title with what matched after it,
 * where it lives and when it changed. 36 px, and two lines and 56 px on phones.
 */
const resultLink =
  'flex w-full min-w-0 rounded-8 px-16 text-body text-text-primary -outline-offset-2 hover:bg-surface-hover';
const small = 'text-small text-text-tertiary';
const idColumn = `min-w-col-id shrink-0 whitespace-nowrap tabular-nums ${small}`;

type ResultProps = {
  href: string;
  onOpen: () => void;
  phone: boolean;
  /** Where an issue has its priority: 16 px. */
  lead: ReactNode;
  id: ReactNode;
  /** Where an issue has its status: 14 px, kept empty by the others so the titles line up. */
  status?: ReactNode;
  title: ReactNode;
  /** What matched in the description or a comment. */
  detail?: ReactNode;
  place: ReactNode;
  changed?: string;
};

function Result({ href, onOpen, phone, lead, id, status, title, detail, place, changed }: ResultProps) {
  const glyphs = (
    <>
      <span className="flex w-16 shrink-0 justify-center">{lead}</span>
      {!phone && (
        <span className={idColumn} translate="no">
          {id}
        </span>
      )}
      <span className="flex w-14 shrink-0 justify-center">{status}</span>
    </>
  );
  return (
    <li>
      <Link
        data-result
        href={href}
        onClick={onOpen}
        className={cx(resultLink, phone ? 'h-56 flex-col justify-center gap-2' : 'h-row items-center gap-12 md:pl-32')}
      >
        {phone ? (
          <>
            <span className="flex min-w-0 items-center gap-8">
              {glyphs}
              <span className="min-w-0 truncate">{title}</span>
            </span>
            <span className="flex min-w-0 items-center gap-8">
              <span aria-hidden className="w-16 shrink-0" />
              <span aria-hidden className="w-14 shrink-0" />
              {/* A document has no ID: its second line starts under its title. */}
              {id !== null && (
                <span className={idColumn} translate="no">
                  {id}
                </span>
              )}
              <span className={`min-w-0 truncate ${small}`}>{detail ?? place}</span>
            </span>
          </>
        ) : (
          <>
            {glyphs}
            <span className="flex min-w-0 flex-1 items-baseline gap-12">
              <span className="min-w-0 max-w-full shrink-0 truncate">{title}</span>
              {detail && <span className={`min-w-0 flex-1 truncate ${small}`}>{detail}</span>}
            </span>
            <span className={`w-112 shrink-0 truncate ${small}`}>{place}</span>
            <span className={`w-col-date shrink-0 whitespace-nowrap text-right ${small}`}>
              {changed && <time dateTime={changed}>{listDate(changed)}</time>}
            </span>
          </>
        )}
      </Link>
    </li>
  );
}

type HitProps<T> = { hit: T; workspace: string; onOpen: () => void; phone: boolean };

function IssueResult({ hit, workspace, onOpen, phone }: HitProps<IssueHit>) {
  const { issue, project, key, movedFrom, match, titleRanges } = hit;
  return (
    <Result
      href={routes.issue(workspace, hasIssueNumber(issue) ? key : issue.id)}
      onOpen={onOpen}
      phone={phone}
      lead={<PriorityIcon priority={issue.priority} />}
      id={movedFrom ?? key}
      status={<IssueStatusIcon issue={issue} />}
      title={<HighlightedText text={issue.title} ranges={titleRanges} />}
      detail={
        movedFrom ? (
          `moved to ${key}`
        ) : match ? (
          <>
            {match.field === 'comment' && 'Comment: '}
            <HighlightedText text={match.snippet} ranges={match.ranges} />
          </>
        ) : undefined
      }
      place={project.name}
      changed={issue.updated_at}
    />
  );
}

function ProjectResult({ hit, workspace, onOpen, phone }: HitProps<ProjectHit>) {
  const { project, teamName, nameRanges } = hit;
  return (
    <Result
      href={routes.project(workspace, project.prefix)}
      onOpen={onOpen}
      phone={phone}
      lead={<ProjectGlyph project={project} />}
      id={project.prefix}
      title={<HighlightedText text={project.name} ranges={nameRanges} />}
      place={project.archived_at === null ? teamName : 'Archived'}
    />
  );
}

function DocumentResult({ hit, workspace, onOpen, phone }: HitProps<DocumentHit>) {
  const { document, place, titleRanges, match } = hit;
  return (
    <Result
      href={routes.document(workspace, document.id)}
      onOpen={onOpen}
      phone={phone}
      lead={<DocumentGlyph document={document} />}
      id={null}
      title={<HighlightedText text={document.title} ranges={titleRanges} />}
      detail={match ? <HighlightedText text={match.snippet} ranges={match.ranges} /> : undefined}
      place={place}
      changed={document.updated_at}
    />
  );
}

function Section({
  title,
  count,
  action,
  children,
}: {
  title: string;
  /** How many there are, beside the title as on an issue group's header. */
  count?: number;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section aria-label={title} className="flex flex-col gap-2 pt-8">
      {/* The group band of the issue list. */}
      <div className="flex h-32 items-center justify-between gap-8 rounded-8 bg-surface-group-header pr-16 pl-16 md:pl-32">
        <div className="flex items-center gap-8">
          <h2 className="m-0 text-body-medium text-text-primary">{title}</h2>
          {count !== undefined && <span className="text-small text-text-tertiary tabular-nums">{count}</span>}
        </div>
        {action}
      </div>
      <ul className="m-0 flex list-none flex-col p-0">{children}</ul>
    </section>
  );
}

type RecentProps = {
  owner: RecentOwner;
  onChoose: (text: string) => void;
  /** A search was taken off the list, with its place in it, or all of them (`0`): its button is gone. */
  onRemoved: (at: number) => void;
};

function RecentSearches({ owner, onChoose, onRemoved }: RecentProps) {
  const recent = useRecentSearches(owner);
  if (recent.length === 0) {
    return (
      <EmptyBody
        icon={IconSearch}
        sentence="Search issues and projects"
        hint="By title, ID, description or comment, or filter the issues."
        className="flex-1"
      />
    );
  }
  return (
    <Section
      title="Recent searches"
      action={
        <Button
          variant="text"
          size="small"
          // The text ends where the result counts and the rows' crosses do.
          className="-mr-8"
          onClick={() => {
            clearRecentSearches(owner);
            onRemoved(0);
          }}
        >
          Clear
        </Button>
      }
    >
      {recent.map((search, at) => (
        <li key={search} className="flex items-center gap-4 md:pr-10">
          <button
            type="button"
            data-result
            className={`${resultLink} h-row items-center gap-12 text-left max-md:h-44 md:pl-32`}
            onClick={() => onChoose(search)}
          >
            <Icon as={IconClockHour4} className="shrink-0 text-text-tertiary" />
            <span className="min-w-0 flex-1 truncate">{search}</span>
          </button>
          <IconButton
            icon={IconX}
            label={`Remove “${search}” from recent searches`}
            className="max-md:size-44"
            onClick={() => {
              removeRecentSearch(owner, search);
              onRemoved(at);
            }}
          />
        </li>
      ))}
    </Section>
  );
}

/**
 * The search page (#706), `/{workspace}/search`: the words and the filters of the address over the local copy, so it
 * works offline and lists what the person may see. Projects are found by the words; issues by the words and the
 * filters, or by the filters alone (the last updated first). Without either it lists the recent searches.
 *
 * Arrow keys move between the field and the results; `Enter` opens one. A search is remembered when it led somewhere
 * (a result opened) or `Enter` was pressed in the field.
 */
export function SearchPage({ workspace }: { workspace: string }) {
  const identity = useSyncIdentity();
  const userId = identity?.userId ?? null;
  const owner = identity ? { userId: identity.userId, workspaceId: identity.workspaceId } : null;
  const storeReady = useStoreStatus() === 'ready';
  const sync = useSyncStatus();
  const filterState = useIssueFilters();
  const panel = useFiltersPanel();
  const createIssue = useCreateIssue();
  const [text, setText, writeAddress] = useSearchText();
  const phone = usePhone();
  const input = useRef<HTMLInputElement>(null);
  const results = useRef<HTMLDivElement>(null);

  // "Show more" counts for one search: other words or filters start from the first page again.
  const search = `${text.trim()}\n${filtersKey(filterState.filters)}`;
  const [shown, setShown] = useState({ search, limit: SEARCH_PAGE_SIZE });
  const limit = shown.search === search ? shown.limit : SEARCH_PAGE_SIZE;
  const { issues, total, projects, projectTotal } = useSearchResults(userId, text, filterState.filters, limit);
  // Until the copy has had its first pull, "nothing found" would not be true: the states of the other lists.
  const { kind } = myIssuesViewState({
    identified: identity !== null,
    storeReady,
    sync,
    issueCount: total,
    filtersActive: false,
    matchingCount: total,
  });
  const waiting = kind === 'loading' || kind === 'offline' || kind === 'error';

  const idle = text.trim() === '' && !filterState.active;
  // Documents (#710) are found by the words alone: the filters are about issues.
  const documents = useQuery(`search-documents:${userId}:${text}`, (query) =>
    userId ? searchDocuments(query, userId, text, DOCUMENT_LIMIT) : [],
  );
  const nothing = !idle && issues.length === 0 && projects.length === 0 && documents.length === 0;

  useEffect(() => {
    input.current?.focus();
  }, []);

  const remember = () => {
    writeAddress();
    if (owner) addRecentSearch(owner, text);
  };

  /** The control that had focus is gone: the row at `at` takes it, or the one before, or the field. */
  const focusRow = (at: number) =>
    restoreLostFocus(() => {
      const rows = [...(results.current?.querySelectorAll<HTMLElement>('[data-result]') ?? [])];
      (rows[Math.min(at, rows.length - 1)] ?? input.current)?.focus();
    });

  /** `↓` and `↑` walk the field and the results. */
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const rows = [...(results.current?.querySelectorAll<HTMLElement>('[data-result]') ?? [])];
    const at = rows.indexOf(document.activeElement as HTMLElement);
    if (at < 0 && document.activeElement !== input.current) return;
    event.preventDefault();
    const next = at + (event.key === 'ArrowDown' ? 1 : -1);
    if (next < 0) input.current?.focus();
    else rows[Math.min(next, rows.length - 1)]?.focus();
  };

  const count = idle ? '' : `${total === 1 ? '1 issue' : `${total} issues`}`;

  return (
    <FiltersLayout
      find={false}
      panel={
        <FiltersPanel
          state={filterState}
          scope={EVERYTHING}
          matchCount={total}
          open={panel.open}
          onClose={panel.close}
          onOpen={panel.show}
        />
      }
    >
      <ShellHeader
        title="Search"
        search={false}
        actions={
          <FilterToggle
            onClick={panel.toggle}
            count={filterState.count}
            pressed={panel.open}
            active={filterState.active}
          />
        }
      />
      <ShellContent className="flex flex-col">
        {/* A column that fills the card, so an empty state sits in its middle as on the other pages. */}
        {/* biome-ignore lint/a11y/noStaticElementInteractions: the arrows move focus between the controls inside. */}
        <div onKeyDown={onKeyDown} className="flex flex-1 flex-col">
          {/* As wide as a form field, from where the results' own text starts: a line-long field reads as a header. */}
          <div className="max-w-640 px-16 py-8">
            <TextInput
              ref={input}
              type="search"
              name="q"
              aria-label="Search issues and projects"
              placeholder="Search…"
              value={text}
              onChange={(event) => setText(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') remember();
                if (event.key === 'Escape' && text) {
                  event.preventDefault();
                  setText('');
                }
              }}
            />
          </div>
          <FilterBar inset state={filterState} onOpenPanel={panel.show} />
          <p role="status" className="sr-only">
            {count}
          </p>
          <div ref={results} className="flex flex-1 flex-col">
            <ListStateBody
              state={waiting ? kind : 'list'}
              empty={null}
              onClearFilters={filterState.clear}
              list={
                idle ? (
                  owner && (
                    <RecentSearches
                      owner={owner}
                      onChoose={(chosen) => {
                        setText(chosen);
                        input.current?.focus();
                      }}
                      onRemoved={focusRow}
                    />
                  )
                ) : nothing ? (
                  <EmptyBody
                    icon={filterState.active ? IconFilterOff : IconSearchOff}
                    sentence={text.trim() ? `Nothing found for “${text.trim()}”` : 'No issues match these filters'}
                    hint={filterState.active ? 'Change the filters, or clear them.' : 'Try other words.'}
                    className="flex-1"
                  >
                    {filterState.active ? (
                      <Button onClick={filterState.clear}>Clear filters</Button>
                    ) : (
                      <Button icon={IconPlus} onClick={() => createIssue.open()}>
                        Create issue
                      </Button>
                    )}
                  </EmptyBody>
                ) : (
                  <>
                    {projects.length > 0 && (
                      <Section title="Projects" count={projectTotal}>
                        {projects.map((hit) => (
                          <ProjectResult
                            key={hit.project.id}
                            hit={hit}
                            workspace={workspace}
                            onOpen={remember}
                            phone={phone}
                          />
                        ))}
                        {projectTotal > projects.length && (
                          <li className="px-16 py-6 text-small text-text-tertiary md:pl-32">
                            {projectTotal - projects.length} more. Type more to narrow the projects.
                          </li>
                        )}
                      </Section>
                    )}
                    {documents.length > 0 && (
                      <Section title="Documents" count={documents.length}>
                        {documents.map((hit) => (
                          <DocumentResult
                            key={hit.document.id}
                            hit={hit}
                            workspace={workspace}
                            onOpen={remember}
                            phone={phone}
                          />
                        ))}
                      </Section>
                    )}
                    {issues.length > 0 && (
                      <Section title="Issues" count={total}>
                        {issues.map((hit) => (
                          <IssueResult
                            key={hit.issue.id}
                            hit={hit}
                            workspace={workspace}
                            onOpen={remember}
                            phone={phone}
                          />
                        ))}
                      </Section>
                    )}
                    {total > issues.length && (
                      <div className="px-16 py-8">
                        <Button
                          variant="secondary"
                          onClick={() => {
                            setShown({ search, limit: limit + SEARCH_PAGE_SIZE });
                            // With the last page the button goes: focus moves to the first row it brought.
                            focusRow(projects.length + documents.length + issues.length);
                          }}
                        >
                          Show more
                        </Button>
                      </div>
                    )}
                  </>
                )
              }
            />
          </div>
        </div>
      </ShellContent>
    </FiltersLayout>
  );
}

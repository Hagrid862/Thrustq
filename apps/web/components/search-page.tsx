'use client';

import { IconClockHour4, IconX } from '@tabler/icons-react';
import { hasIssueNumber, hasSearchFilters, parseSearchQuery } from '@thrustq/shared';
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
import { Button } from './button';
import { DocumentGlyph } from './document-glyph';
import { EmptyState } from './empty-state';
import { FilterBar } from './filter-bar';
import { FilterToggle } from './filter-toggle';
import { FiltersLayout, FiltersPanel } from './filters-panel';
import { HighlightedText } from './highlighted-text';
import { Icon } from './icon';
import { IconButton } from './icon-button';
import { IssueStatusIcon } from './issue-status-icon';
import { ListHeading, listRow, stateArrival } from './list-heading';
import { ListStateBody } from './list-state-body';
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

const resultLink = cx(listRow, 'min-h-row w-full py-1.5 text-body text-text-primary -outline-offset-2 max-md:min-h-11');

function IssueResult({ hit, workspace, onOpen }: { hit: IssueHit; workspace: string; onOpen: () => void }) {
  const { issue, project, key, movedFrom, match, titleRanges } = hit;
  return (
    <li>
      <Link
        data-result
        href={routes.issue(workspace, hasIssueNumber(issue) ? key : issue.id)}
        onClick={onOpen}
        className={resultLink}
      >
        <IssueStatusIcon issue={issue} />
        <span className="w-col-id shrink-0 truncate text-small text-text-tertiary">{movedFrom ?? key}</span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate">
            <HighlightedText text={issue.title} ranges={titleRanges} />
          </span>
          {(movedFrom || match) && (
            <span className="truncate text-small text-text-tertiary">
              {movedFrom ? (
                `moved to ${key}`
              ) : match ? (
                <>
                  {match.field === 'comment' && 'Comment: '}
                  <HighlightedText text={match.snippet} ranges={match.ranges} />
                </>
              ) : null}
            </span>
          )}
        </span>
        <span className="max-w-40 shrink-0 truncate text-small text-text-tertiary max-md:hidden">{project.name}</span>
      </Link>
    </li>
  );
}

function ProjectResult({ hit, workspace, onOpen }: { hit: ProjectHit; workspace: string; onOpen: () => void }) {
  const { project, teamName, nameRanges } = hit;
  return (
    <li>
      <Link data-result href={routes.project(workspace, project.prefix)} onClick={onOpen} className={resultLink}>
        <ProjectGlyph project={project} />
        <span className="min-w-0 flex-1 truncate">
          <HighlightedText text={project.name} ranges={nameRanges} />
        </span>
        <span className="shrink-0 text-small text-text-tertiary">
          {project.archived_at === null ? teamName : 'Archived'}
        </span>
      </Link>
    </li>
  );
}

function DocumentResult({ hit, workspace, onOpen }: { hit: DocumentHit; workspace: string; onOpen: () => void }) {
  const { document, place, titleRanges, match } = hit;
  return (
    <li>
      <Link data-result href={routes.document(workspace, document.id)} onClick={onOpen} className={resultLink}>
        <DocumentGlyph document={document} />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate">
            <HighlightedText text={document.title} ranges={titleRanges} />
          </span>
          {match && (
            <span className="truncate text-small text-text-tertiary">
              <HighlightedText text={match.snippet} ranges={match.ranges} />
            </span>
          )}
        </span>
        <span className="max-w-40 shrink-0 truncate text-small text-text-tertiary max-md:hidden">{place}</span>
      </Link>
    </li>
  );
}

function Section({
  title,
  count,
  action,
  children,
}: {
  title: string;
  count?: number;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section aria-label={title} className={cx('flex flex-col', stateArrival)}>
      <ListHeading heading title={title} count={count} className={action ? 'justify-between' : undefined}>
        {action}
      </ListHeading>
      <ul className="m-0 flex list-none flex-col p-0">{children}</ul>
    </section>
  );
}

type RecentProps = {
  owner: RecentOwner;
  onChoose: (text: string) => void;
  /** A search was taken off the list, with its place in it, or all of them (`0`): its button is gone. */
  onRemoved: (at: number) => void;
  /** Opens the filters, the other way to find an issue. */
  onFilter: () => void;
};

function RecentSearches({ owner, onChoose, onRemoved, onFilter }: RecentProps) {
  const recent = useRecentSearches(owner);
  if (recent.length === 0) {
    return <EmptyState kind="search" onFilter={onFilter} />;
  }
  return (
    <Section
      title="Recent searches"
      action={
        <Button
          variant="text"
          size="small"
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
        <li key={search} className="flex items-center gap-1">
          <button type="button" data-result className={`${resultLink} text-left`} onClick={() => onChoose(search)}>
            <Icon as={IconClockHour4} className="shrink-0 text-text-tertiary" />
            <span className="min-w-0 flex-1 truncate">{search}</span>
          </button>
          <IconButton
            icon={IconX}
            label={`Remove “${search}” from recent searches`}
            className="max-md:size-11"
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
  const [text, setText, writeAddress] = useSearchText();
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
    // Typed filters are about issues, like the panel's.
    userId && !hasSearchFilters(parseSearchQuery(text)) ? searchDocuments(query, userId, text, DOCUMENT_LIMIT) : [],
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
        actions={
          <FilterToggle
            onClick={panel.toggle}
            count={filterState.count}
            pressed={panel.open}
            active={panel.open || filterState.active}
          />
        }
      />
      <ShellContent width="page">
        {/* biome-ignore lint/a11y/noStaticElementInteractions: the arrows move focus between the controls inside. */}
        <div onKeyDown={onKeyDown}>
          <div className="pb-2">
            <TextInput
              ref={input}
              type="search"
              aria-label="Search issues and projects"
              placeholder="Search… status:done assignee:me label:bug project:WEB"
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
          <FilterBar state={filterState} onOpenPanel={panel.show} />
          <p role="status" className="sr-only">
            {count}
          </p>
          <div ref={results}>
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
                      onFilter={panel.show}
                    />
                  )
                ) : nothing ? (
                  text.trim() ? (
                    <EmptyState kind="not-found" words={text.trim()} />
                  ) : (
                    <EmptyState kind="no-results" onClearFilters={filterState.clear} />
                  )
                ) : (
                  <div className="flex flex-col gap-1">
                    {projects.length > 0 && (
                      <Section title="Projects" count={projectTotal}>
                        {projects.map((hit) => (
                          <ProjectResult key={hit.project.id} hit={hit} workspace={workspace} onOpen={remember} />
                        ))}
                        {projectTotal > projects.length && (
                          <li className="px-4 py-1.5 text-small text-text-tertiary">
                            {projectTotal - projects.length} more. Type more to narrow the projects.
                          </li>
                        )}
                      </Section>
                    )}
                    {documents.length > 0 && (
                      <Section title="Documents" count={documents.length}>
                        {documents.map((hit) => (
                          <DocumentResult key={hit.document.id} hit={hit} workspace={workspace} onOpen={remember} />
                        ))}
                      </Section>
                    )}
                    {issues.length > 0 && (
                      <Section title="Issues" count={total}>
                        {issues.map((hit) => (
                          <IssueResult key={hit.issue.id} hit={hit} workspace={workspace} onOpen={remember} />
                        ))}
                      </Section>
                    )}
                    {total > issues.length && (
                      <div className="px-4 py-2">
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
                  </div>
                )
              }
            />
          </div>
        </div>
      </ShellContent>
    </FiltersLayout>
  );
}

import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  Comment,
  CommentPage,
  CreateIssueBody,
  Issue,
  IssueDetail,
  IssuePage,
  MemberList,
  ProjectList,
  SearchResult,
  StatusList,
  TeamList,
  UpdateIssueBody,
} from '@thrustq/shared';
import { useApi } from '../auth/session-context';
import { newRequestKey } from '../lib/ids';

export interface IssueListFilter {
  assignee_id?: string;
  project_id?: string;
  team_id?: string;
  status?: string;
}

/** The longest page the API gives. */
const PAGE = 50;

export function useIssues(filter: IssueListFilter) {
  const { request, workspace } = useApi();
  return useInfiniteQuery({
    queryKey: ['issues', filter],
    queryFn: ({ pageParam, signal }) =>
      request<IssuePage>(`${workspace}/issues`, {
        query: { ...filter, limit: PAGE, cursor: pageParam },
        signal,
      }),
    initialPageParam: '',
    getNextPageParam: (page) => page.next_cursor ?? undefined,
  });
}

export function useIssue(idOrKey: string) {
  const { request } = useApi();
  return useQuery({
    queryKey: ['issue', idOrKey],
    // Comments are asked for on their own, and Activity is not shown, so the detail carries one row of each.
    queryFn: ({ signal }) =>
      request<IssueDetail>(`/issues/${encodeURIComponent(idOrKey)}`, {
        query: { comments_limit: 1, activity_limit: 1 },
        signal,
      }),
  });
}

export function useComments(idOrKey: string) {
  const { request } = useApi();
  return useInfiniteQuery({
    queryKey: ['comments', idOrKey],
    queryFn: ({ pageParam, signal }) =>
      request<CommentPage>(`/issues/${encodeURIComponent(idOrKey)}/comments`, {
        query: { limit: PAGE, cursor: pageParam },
        signal,
      }),
    initialPageParam: '',
    getNextPageParam: (page) => page.next_cursor ?? undefined,
  });
}

export function useTeams() {
  const { request, workspace } = useApi();
  return useQuery({
    queryKey: ['teams'],
    queryFn: ({ signal }) => request<TeamList>(`${workspace}/teams`, { signal }),
    select: (data) => data.teams,
  });
}

export function useProjects() {
  const { request, workspace } = useApi();
  return useQuery({
    queryKey: ['projects'],
    queryFn: ({ signal }) => request<ProjectList>(`${workspace}/projects`, { signal }),
    select: (data) => data.projects,
  });
}

export function useMembers() {
  const { request, workspace } = useApi();
  return useQuery({
    queryKey: ['members'],
    queryFn: ({ signal }) => request<MemberList>(`${workspace}/members`, { signal }),
    select: (data) => data.members,
  });
}

export function useTeamStatuses() {
  const { request, workspace } = useApi();
  return useQuery({
    queryKey: ['statuses'],
    queryFn: ({ signal }) => request<StatusList>(`${workspace}/statuses`, { signal }),
    select: (data) => data.team_statuses,
  });
}

export function useSearch(text: string) {
  const { request, workspace } = useApi();
  // The API takes at most 8 words and 200 characters.
  const q = text.trim().split(/\s+/).slice(0, 8).join(' ').slice(0, 200);
  return useQuery({
    queryKey: ['search', q],
    queryFn: ({ signal }) => request<SearchResult>(`${workspace}/search`, { query: { q, limit: 30 }, signal }),
    select: (data) => data.items,
    enabled: q.length > 0,
    placeholderData: (previous) => previous,
  });
}

/** Every list an issue can be in. */
function useRefreshLists() {
  const queries = useQueryClient();
  return () => Promise.all([['issues'], ['search']].map((queryKey) => queries.invalidateQueries({ queryKey })));
}

/**
 * Changes one issue. The screen shows `preview` at once; the server's answer then replaces it, and a refusal puts the
 * old issue back.
 */
export function useUpdateIssue(idOrKey: string) {
  const { request } = useApi();
  const queries = useQueryClient();
  const refresh = useRefreshLists();
  const queryKey = ['issue', idOrKey];
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: UpdateIssueBody; preview?: Partial<Issue> }) =>
      request<Issue>(`/issues/${id}`, { method: 'PATCH', body, idempotencyKey: newRequestKey() }),
    onMutate: async ({ preview }) => {
      await queries.cancelQueries({ queryKey });
      const before = queries.getQueryData<IssueDetail>(queryKey);
      if (before && preview) queries.setQueryData<IssueDetail>(queryKey, { ...before, ...preview });
      return { before };
    },
    onError: (_error, _variables, context) => {
      if (context?.before) queries.setQueryData(queryKey, context.before);
    },
    onSuccess: (issue) => {
      queries.setQueryData<IssueDetail>(queryKey, (current) => (current ? { ...current, ...issue } : current));
    },
    onSettled: () => Promise.all([queries.invalidateQueries({ queryKey }), refresh()]),
  });
}

export function useCreateIssue() {
  const { request, workspace } = useApi();
  const refresh = useRefreshLists();
  return useMutation({
    // The key travels with the input, so a retry of the same input can't make the issue twice.
    mutationFn: ({ body, requestKey }: { body: CreateIssueBody; requestKey: string }) =>
      request<Issue>(`${workspace}/issues`, { method: 'POST', body, idempotencyKey: requestKey }),
    onSuccess: refresh,
  });
}

export function useAddComment(idOrKey: string) {
  const { request } = useApi();
  const queries = useQueryClient();
  return useMutation({
    mutationFn: ({ body, requestKey }: { body: string; requestKey: string }) =>
      request<Comment>(`/issues/${encodeURIComponent(idOrKey)}/comments`, {
        method: 'POST',
        body: { body },
        idempotencyKey: requestKey,
      }),
    onSuccess: () => queries.invalidateQueries({ queryKey: ['comments', idOrKey] }),
  });
}

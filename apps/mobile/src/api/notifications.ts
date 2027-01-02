import { type InfiniteData, useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import type { NotificationEntry, NotificationPage } from '@thrustq/shared';
import { useApi } from '../auth/session-context';
import { newRequestKey } from '../lib/ids';
import { unreadLabel } from '../lib/notifications';
import { ApiError } from './client';

const PAGE = 50;
/** How often the Inbox is asked for again while the app is open, so the tab's count follows. */
const POLL_MS = 60_000;

/**
 * The Inbox, or with `archived` the archive, a page at a time: newest first, read and unread together. An instance from
 * before `order` and `archived` refuses them: its Inbox is then asked for without, and has unread first.
 */
export function useNotifications(archived = false) {
  const { request, workspace } = useApi();
  return useInfiniteQuery({
    queryKey: ['notifications', archived ? 'archive' : 'inbox'],
    queryFn: async ({ pageParam, signal }) => {
      const ask = (query: Record<string, string | undefined>) =>
        request<NotificationPage>(`${workspace}/notifications`, {
          query: { limit: PAGE, cursor: pageParam, ...query },
          signal,
        });
      try {
        return await ask({ order: 'newest', archived: archived ? 'true' : undefined });
      } catch (error) {
        if (archived || !(error instanceof ApiError && error.code === 'validation_failed')) throw error;
        return ask({});
      }
    },
    initialPageParam: '',
    getNextPageParam: (page) => page.next_cursor ?? undefined,
    refetchInterval: archived ? false : POLL_MS,
  });
}

/**
 * How many are unread, for the tab and the title. Asked for unread first (no `order`), so the count is right however old
 * the unread ones are. The API has no count for a token.
 */
export function useUnreadCount(): string | null {
  const { request, workspace } = useApi();
  const count = useInfiniteQuery({
    queryKey: ['notifications', 'count'],
    queryFn: ({ signal }) => request<NotificationPage>(`${workspace}/notifications`, { query: { limit: 100 }, signal }),
    initialPageParam: '',
    getNextPageParam: () => undefined,
    refetchInterval: POLL_MS,
  });
  return unreadLabel(count.data?.pages);
}

export type NotificationChange =
  | { kind: 'read' | 'unread' | 'archive' | 'unarchive'; id: string }
  | { kind: 'read-all' };

type Pages = InfiniteData<NotificationPage, string>;

/** What a list shows right after the change, before the server has answered. */
export function applyChange(pages: Pages, change: NotificationChange, now = new Date().toISOString()): Pages {
  const each = (item: NotificationEntry): NotificationEntry[] => {
    if (change.kind === 'read-all') return [{ ...item, read_at: item.read_at ?? now }];
    if (item.id !== change.id) return [item];
    if (change.kind === 'read') return [{ ...item, read_at: item.read_at ?? now }];
    if (change.kind === 'unread') return [{ ...item, read_at: null }];
    // Moved between the Inbox and the archive: it leaves the list it is in.
    return [];
  };
  return { ...pages, pages: pages.pages.map((page) => ({ ...page, items: page.items.flatMap(each) })) };
}

/** Read, unread and archive. The lists change at once; a refusal puts them back. */
export function useChangeNotification() {
  const { request, session } = useApi();
  const queries = useQueryClient();
  const queryKey = ['notifications'];
  const mutationKey = ['notification'];

  const send = (change: NotificationChange) => {
    if (change.kind === 'read-all') {
      return request('/notifications/read', {
        method: 'POST',
        body: { all: true, workspace_id: session.workspace.id },
      });
    }
    if (change.kind === 'read') return request('/notifications/read', { method: 'POST', body: { ids: [change.id] } });
    const path = `/notifications/${change.id}`;
    const idempotencyKey = newRequestKey();
    return change.kind === 'unread'
      ? request(`${path}/read`, { method: 'PUT', body: { read: false }, idempotencyKey })
      : request(`${path}/archived`, {
          method: 'PUT',
          body: { archived: change.kind === 'archive' },
          idempotencyKey,
        });
  };

  return useMutation({
    mutationKey,
    mutationFn: send,
    onMutate: async (change) => {
      await queries.cancelQueries({ queryKey });
      const before = queries.getQueriesData<Pages>({ queryKey });
      queries.setQueriesData<Pages>({ queryKey }, (pages) => pages && applyChange(pages, change));
      return { before };
    },
    onError: (_error, _change, context) => {
      for (const [key, pages] of context?.before ?? []) queries.setQueryData(key, pages);
    },
    // Only after the last of several changes: an earlier answer would bring back what the later ones removed.
    onSettled: () => (queries.isMutating({ mutationKey }) === 1 ? queries.invalidateQueries({ queryKey }) : undefined),
  });
}

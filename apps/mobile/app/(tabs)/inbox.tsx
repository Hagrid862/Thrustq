import {
  EmptyState,
  IconButton,
  PullToRefresh,
  Segment,
  SegmentedControl,
  Spinner,
  Text,
  useColor,
  useToastManager,
  VirtualList,
} from '@lurtia/lurt-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { Archive, CheckCheck, Inbox } from 'lucide-react-native';
import { useCallback, useMemo, useState } from 'react';
import { View } from 'react-native';
import {
  type NotificationChange,
  useChangeNotification,
  useNotifications,
  useUnreadCount,
} from '../../src/api/notifications';
import { useApi } from '../../src/auth/session-context';
import { type InboxRow, inboxRows } from '../../src/lib/notifications';
import { NotificationRow } from '../../src/ui/notification-row';
import { Appear, Screen } from '../../src/ui/screen';
import { ErrorState, errorText, LoadingRows } from '../../src/ui/states';

function NotificationList({ archived, change }: { archived: boolean; change: (change: NotificationChange) => void }) {
  const router = useRouter();
  const { canWrite } = useApi();
  const list = useNotifications(archived);
  const muted = useColor('text-muted');
  const rows = useMemo(() => inboxRows(list.data?.pages.flatMap((page) => page.items) ?? []), [list.data]);
  const { refetch } = list;
  // Coming back from an issue, or from another tab, asks again.
  useFocusEffect(
    useCallback(() => {
      refetch({ cancelRefetch: false });
    }, [refetch]),
  );

  if (list.isPending) return <LoadingRows />;
  if (list.isError && !list.data) return <ErrorState error={list.error} onRetry={() => refetch()} />;

  return (
    <Appear className="flex-1">
      <PullToRefresh onRefresh={() => refetch()}>
        <VirtualList<InboxRow>
          className="flex-1"
          aria-label={archived ? 'Archived notifications' : 'Notifications'}
          items={rows}
          getKey={(row) => row.key}
          estimateSize={68}
          renderItem={(row) => {
            if (row.type === 'header') {
              return (
                <View className="px-2 pb-1 pt-3" role="heading">
                  <Text size="sm" weight="semibold" tone="muted">
                    {row.title}
                  </Text>
                </View>
              );
            }
            const { item } = row;
            return (
              <NotificationRow
                item={item}
                archived={archived}
                onChange={canWrite ? (kind) => change({ kind, id: item.id }) : undefined}
                onPress={() => {
                  if (canWrite && item.read_at === null) change({ kind: 'read', id: item.id });
                  router.push(`/issues/${item.issue.key}`);
                }}
              />
            );
          }}
          empty={
            <EmptyState
              title={archived ? 'Nothing in the archive' : "You're all caught up"}
              description={
                archived ? 'Notifications you archive are kept here.' : 'What happens on your issues shows up here.'
              }
              icon={archived ? <Archive size={24} color={muted} /> : <Inbox size={24} color={muted} />}
            />
          }
          onEndReached={() => {
            if (list.hasNextPage && !list.isFetchingNextPage) list.fetchNextPage();
          }}
          onEndReachedThreshold={0.6}
          ListFooterComponent={
            list.isFetchingNextPage ? (
              <View className="items-center p-4">
                <Spinner />
              </View>
            ) : undefined
          }
          contentContainerStyle={{ paddingHorizontal: 12, paddingBottom: 24 }}
        />
      </PullToRefresh>
    </Appear>
  );
}

export default function InboxScreen() {
  const toasts = useToastManager();
  const { canWrite } = useApi();
  const [view, setView] = useState<'inbox' | 'archive'>('inbox');
  const { mutate } = useChangeNotification();
  const unread = useUnreadCount();

  const change = (next: NotificationChange) =>
    mutate(next, {
      onError: (error) => toasts.add({ type: 'error', title: 'Not saved', description: errorText(error) }),
    });

  return (
    <Screen
      title="Inbox"
      subtitle={unread ? `${unread} unread` : undefined}
      actions={
        canWrite && unread && view === 'inbox' ? (
          <IconButton aria-label="Mark all as read" variant="ghost" onPress={() => change({ kind: 'read-all' })}>
            <CheckCheck />
          </IconButton>
        ) : null
      }
    >
      <View className="px-3 pb-2">
        <SegmentedControl
          fullWidth
          aria-label="Which notifications"
          value={view}
          onValueChange={(next) => setView(next as 'inbox' | 'archive')}
        >
          <Segment value="inbox">Inbox</Segment>
          <Segment value="archive">Archive</Segment>
        </SegmentedControl>
      </View>
      <NotificationList key={view} archived={view === 'archive'} change={change} />
    </Screen>
  );
}

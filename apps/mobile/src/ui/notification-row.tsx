import { ListItem, type SwipeAction, SwipeableRow, Text, useColor } from '@lurtia/lurt-native';
import type { NotificationEntry } from '@thrustq/shared';
import {
  AlarmClock,
  Archive,
  ArchiveRestore,
  CalendarClock,
  GitPullRequest,
  Mail,
  MailOpen,
} from 'lucide-react-native';
import { View } from 'react-native';
import Animated, { ZoomIn, ZoomOut } from 'react-native-reanimated';
import { isSystem, notificationActor, notificationPhrase, notificationTime } from '../lib/notifications';
import { PersonAvatar } from './person-avatar';

const SYSTEM_ICONS = { reminder: AlarmClock, due_soon: CalendarClock, pull_request: GitPullRequest } as const;

interface NotificationRowProps {
  item: NotificationEntry;
  onPress: () => void;
  /** In the archive the only action is taking it back. */
  archived: boolean;
  /** Without it (a read token) the row has no actions. */
  onChange?: (kind: 'read' | 'unread' | 'archive' | 'unarchive') => void;
}

/** One notification: what it is about, who did what, and when. Swipe it to mark it or to archive it. */
export function NotificationRow({ item, onPress, archived, onChange }: NotificationRowProps) {
  const muted = useColor('text-muted');
  const unread = item.read_at === null;
  const phrase = notificationPhrase(item);
  const SystemIcon = isSystem(item) ? SYSTEM_ICONS[item.type as keyof typeof SYSTEM_ICONS] : undefined;

  const leading: SwipeAction[] =
    onChange && !archived
      ? [
          unread
            ? { label: 'Read', icon: <MailOpen />, tone: 'accent', onPress: () => onChange('read') }
            : { label: 'Unread', icon: <Mail />, tone: 'accent', onPress: () => onChange('unread') },
        ]
      : [];
  const trailing: SwipeAction[] = onChange
    ? [
        archived
          ? {
              label: 'Unarchive',
              icon: <ArchiveRestore />,
              tone: 'success',
              destructive: true,
              onPress: () => onChange('unarchive'),
            }
          : {
              label: 'Archive',
              icon: <Archive />,
              tone: 'warning',
              destructive: true,
              onPress: () => onChange('archive'),
            },
      ]
    : [];

  return (
    <SwipeableRow
      className="rounded-lg"
      leadingActions={leading}
      trailingActions={trailing}
      testID={`notification-${item.issue.key}`}
    >
      <ListItem
        aria-label={[
          phrase,
          `${item.issue.key}: ${item.issue.title}`,
          unread ? 'unread' : 'read',
          notificationTime(item.created_at),
        ].join(', ')}
        chevron={false}
        onPress={onPress}
        leading={
          <View className="self-start pt-0.5">
            {SystemIcon ? (
              <View className="size-8 items-center justify-center rounded-full bg-surface">
                <SystemIcon size={16} color={muted} />
              </View>
            ) : (
              <PersonAvatar person={notificationActor(item)} size="md" />
            )}
          </View>
        }
        title={
          <Text
            size="lg"
            weight={unread ? 'semibold' : 'regular'}
            tone={unread ? 'default' : 'muted'}
            numberOfLines={1}
          >
            {item.issue.title}
          </Text>
        }
        description={
          <View className="flex-row items-center gap-2">
            <Text size="sm" tone="muted" numberOfLines={1} className="shrink">
              {phrase}
            </Text>
            <Text size="sm" tone="subtle">
              {item.issue.key}
            </Text>
          </View>
        }
        trailing={
          <View className="items-end gap-1.5 self-start pt-0.5">
            <Text size="xs" tone="subtle">
              {notificationTime(item.created_at)}
            </Text>
            <View className="size-2">
              {unread ? (
                <Animated.View
                  testID="unread-dot"
                  entering={ZoomIn.duration(180)}
                  exiting={ZoomOut.duration(120)}
                  className="size-2 rounded-full bg-accent"
                />
              ) : null}
            </View>
          </View>
        }
      />
    </SwipeableRow>
  );
}

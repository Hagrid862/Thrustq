import { BottomNavigation, BottomNavigationItem, Text, useColor } from '@lurtia/lurt-native';
import { type BottomTabBarProps, Tabs } from 'expo-router/js-tabs';
import { Folder, Inbox, ListTodo, type LucideIcon, Search, Users } from 'lucide-react-native';
import { View } from 'react-native';
import Animated, { ZoomIn } from 'react-native-reanimated';
import { useUnreadCount } from '../../src/api/notifications';

const TABS = [
  { name: 'index', label: 'My issues', Icon: ListTodo },
  { name: 'inbox', label: 'Inbox', Icon: Inbox },
  { name: 'projects', label: 'Projects', Icon: Folder },
  { name: 'teams', label: 'Teams', Icon: Users },
  { name: 'search', label: 'Search', Icon: Search },
] as const;

/** The bar hands the icon its size and ink. The count sits on its corner, so the label keeps its room. */
function CountedIcon({
  Icon,
  count,
  size = 22,
  color,
}: {
  Icon: LucideIcon;
  count: string;
  size?: number;
  color?: string;
}) {
  return (
    <View>
      <Icon size={size} color={color} />
      {/* Wider than the icon: the pill takes the room it needs and does not wrap. */}
      <View className="absolute -top-1.5 left-3 w-10 items-start">
        <Animated.View entering={ZoomIn.duration(180)} className="min-w-4 items-center rounded-full bg-accent px-1">
          <Text size="xs" weight="semibold" maxFontSizeMultiplier={1} className="text-on-accent">
            {count}
          </Text>
        </Animated.View>
      </View>
    </View>
  );
}

function TabBar({ state, navigateToTab }: BottomTabBarProps) {
  const unread = useUnreadCount();
  return (
    <BottomNavigation
      variant="line"
      value={state.routes[state.index]?.name}
      onValueChange={(name) => {
        const route = state.routes.find((item) => item.name === name);
        if (route) navigateToTab(route.key);
      }}
    >
      {TABS.map(({ name, label, Icon }) => (
        <BottomNavigationItem
          key={name}
          value={name}
          aria-label={name === 'inbox' && unread ? `${label}, ${unread} unread` : label}
          icon={name === 'inbox' && unread ? <CountedIcon Icon={Icon} count={unread} /> : <Icon size={22} />}
        >
          {label}
        </BottomNavigationItem>
      ))}
    </BottomNavigation>
  );
}

export default function TabsLayout() {
  const background = useColor('bg');
  return (
    <Tabs
      screenOptions={{ headerShown: false, animation: 'fade', sceneStyle: { backgroundColor: background } }}
      tabBar={(props) => <TabBar {...props} />}
    >
      {TABS.map((tab) => (
        <Tabs.Screen key={tab.name} name={tab.name} />
      ))}
    </Tabs>
  );
}

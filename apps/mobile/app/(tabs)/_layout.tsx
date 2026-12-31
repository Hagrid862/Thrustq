import { BottomNavigation, BottomNavigationItem, useColor } from '@lurtia/lurt-native';
import { type BottomTabBarProps, Tabs } from 'expo-router/js-tabs';
import { Folder, ListTodo, Search, Users } from 'lucide-react-native';

const TABS = [
  { name: 'index', label: 'My issues', Icon: ListTodo },
  { name: 'projects', label: 'Projects', Icon: Folder },
  { name: 'teams', label: 'Teams', Icon: Users },
  { name: 'search', label: 'Search', Icon: Search },
] as const;

function TabBar({ state, navigateToTab }: BottomTabBarProps) {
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
        <BottomNavigationItem key={name} value={name} icon={<Icon size={22} />}>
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

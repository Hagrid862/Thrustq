import { AppBar, useColor } from '@lurtia/lurt-native';
import { useRouter } from 'expo-router';
import type { ReactNode } from 'react';
import { View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';

interface ScreenProps {
  title: string;
  subtitle?: string;
  /** Draws the back button. */
  back?: boolean;
  actions?: ReactNode;
  children: ReactNode;
}

/** A screen under the app bar. Its content fades in; the stack moves the screen itself. */
export function Screen({ title, subtitle, back = false, actions, children }: ScreenProps) {
  const router = useRouter();
  const background = useColor('bg');
  return (
    <View className="flex-1 bg-bg" style={{ backgroundColor: background }}>
      <AppBar
        title={title}
        subtitle={subtitle}
        onBack={back ? () => (router.canGoBack() ? router.back() : router.replace('/')) : undefined}
        actions={actions}
      />
      {children}
    </View>
  );
}

/** What replaces a skeleton or a spinner: it fades in instead of popping up. */
export function Appear({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <Animated.View entering={FadeIn.duration(180)} className={className}>
      {children}
    </Animated.View>
  );
}

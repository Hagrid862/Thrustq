import '../global.css';
import { Inter_400Regular, Inter_500Medium, Inter_600SemiBold } from '@expo-google-fonts/inter';
import { JetBrainsMono_400Regular } from '@expo-google-fonts/jetbrains-mono';
import { ClipboardProvider, LurtProvider, useColor, useThemeName } from '@lurtia/lurt-native';
import { focusManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import * as Clipboard from 'expo-clipboard';
import { useFonts } from 'expo-font';
import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { ApiError } from '../src/api/client';
import { SessionProvider, useSession } from '../src/auth/session-context';
import { PushNotifications } from '../src/push/push-notifications';
import { AppearanceProvider } from '../src/ui/appearance';

SplashScreen.preventAutoHideAsync();
SplashScreen.setOptions({ fade: true, duration: 240 });

function createQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 15_000,
        // A refusal (4xx) will not change by asking again.
        retry: (count, error) => count < 2 && !(error instanceof ApiError && error.status >= 400 && error.status < 500),
      },
    },
  });
}

/** Coming back to the app asks again for what is on the screen. */
function useRefetchOnReturn() {
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => focusManager.setFocused(state === 'active'));
    return () => subscription.remove();
  }, []);
}

function Navigator() {
  const { session } = useSession();
  const [fontsLoaded] = useFonts({
    'Inter-Regular': Inter_400Regular,
    'Inter-Medium': Inter_500Medium,
    'Inter-SemiBold': Inter_600SemiBold,
    'JetBrainsMono-Regular': JetBrainsMono_400Regular,
  });
  const dark = useThemeName() === 'dark';
  const background = useColor('bg');
  const ready = fontsLoaded && session !== undefined;

  useEffect(() => {
    if (ready) SplashScreen.hideAsync();
  }, [ready]);

  if (!ready) return null;

  const base = dark ? DarkTheme : DefaultTheme;
  return (
    <ThemeProvider value={{ ...base, colors: { ...base.colors, background, card: background } }}>
      <Stack
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: background },
          // On iOS the screen on top decides the status bar, so the theme chosen in the app is set here.
          statusBarStyle: dark ? 'light' : 'dark',
          statusBarAnimation: 'fade',
        }}
      >
        <Stack.Protected guard={session !== null}>
          <Stack.Screen name="(tabs)" />
          <Stack.Screen name="compose" options={{ animation: 'slide_from_bottom' }} />
          <Stack.Screen name="issues/[idOrKey]" />
          <Stack.Screen name="projects/[projectId]" />
          <Stack.Screen name="teams/[teamId]" />
          <Stack.Screen name="settings" />
        </Stack.Protected>
        <Stack.Protected guard={session === null}>
          <Stack.Screen name="sign-in" options={{ animation: 'fade' }} />
        </Stack.Protected>
      </Stack>
      {/* After the stack, which has to be there before a tapped notification can open a screen of it. */}
      <PushNotifications />
    </ThemeProvider>
  );
}

export default function RootLayout() {
  const [queries] = useState(createQueryClient);
  useRefetchOnReturn();
  return (
    <LurtProvider toast={{ position: 'top-center' }} sheetOnPhones>
      <ClipboardProvider writeText={(text) => Clipboard.setStringAsync(text)}>
        <QueryClientProvider client={queries}>
          <AppearanceProvider>
            <SessionProvider>
              <Navigator />
            </SessionProvider>
          </AppearanceProvider>
        </QueryClientProvider>
      </ClipboardProvider>
    </LurtProvider>
  );
}

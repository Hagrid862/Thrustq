import { useColor } from '@lurtia/lurt-native';
import * as SecureStore from 'expo-secure-store';
import * as SystemUI from 'expo-system-ui';
import { createContext, type ReactNode, useCallback, useContext, useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { FadeOut } from 'react-native-reanimated';
import { Uniwind } from 'uniwind';

export type Appearance = 'system' | 'light' | 'dark';

const KEY = 'thrustq.appearance';

const AppearanceContext = createContext<{ appearance: Appearance; setAppearance: (next: Appearance) => void } | null>(
  null,
);

/** Light, dark or the system's, remembered on the device. A change of colours cross-fades. */
export function AppearanceProvider({ children }: { children: ReactNode }) {
  const [appearance, setState] = useState<Appearance>('system');
  const background = useColor('bg');
  // The colour being left, laid over the new theme while it fades away.
  const [veil, setVeil] = useState<{ color: string; key: number } | null>(null);

  useEffect(() => {
    SecureStore.getItemAsync(KEY)
      .then((stored) => {
        if (stored !== 'light' && stored !== 'dark') return;
        Uniwind.setTheme(stored);
        setState(stored);
      })
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    SystemUI.setBackgroundColorAsync(background).catch(() => undefined);
  }, [background]);

  useEffect(() => {
    if (!veil) return;
    const timer = setTimeout(() => setVeil(null), 16);
    return () => clearTimeout(timer);
  }, [veil]);

  const setAppearance = useCallback(
    (next: Appearance) => {
      setVeil({ color: background, key: Date.now() });
      Uniwind.setTheme(next);
      setState(next);
      SecureStore.setItemAsync(KEY, next).catch(() => undefined);
    },
    [background],
  );

  return (
    <AppearanceContext.Provider value={{ appearance, setAppearance }}>
      {children}
      {veil ? (
        <Animated.View
          key={veil.key}
          exiting={FadeOut.duration(320)}
          pointerEvents="none"
          style={[StyleSheet.absoluteFill, { backgroundColor: veil.color }]}
        />
      ) : (
        <View />
      )}
    </AppearanceContext.Provider>
  );
}

export function useAppearance() {
  const value = useContext(AppearanceContext);
  if (!value) throw new Error('useAppearance needs an AppearanceProvider');
  return value;
}

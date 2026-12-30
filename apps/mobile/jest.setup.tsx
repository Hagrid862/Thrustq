import 'react-native-gesture-handler/jestSetup';

// Reanimated and Worklets run on the UI thread of a device; here Reanimated's resolver picks its JavaScript version
// and Worklets has its own mock.
jest.mock('react-native-worklets', () => require('react-native-worklets/src/mock'));
require('react-native-reanimated').setUpTests();
jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default);
jest.mock('@gorhom/bottom-sheet', () => require('@gorhom/bottom-sheet/mock'));

// Uniwind compiles class names in Metro, which a test does not run: every theme variable is unset, light theme.
jest.mock('uniwind', () => ({
  useUniwind: () => ({ theme: 'light' }),
  useCSSVariable: () => undefined,
  Uniwind: { setTheme: jest.fn() },
  withUniwind: (component: unknown) => component,
}));

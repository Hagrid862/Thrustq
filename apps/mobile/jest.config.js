/** jest-expo, with what pnpm needs: the packages live under node_modules/.pnpm and ship untranspiled source. */
module.exports = {
  preset: 'jest-expo',
  resolver: 'react-native-reanimated/jest/resolver',
  setupFilesAfterEnv: ['<rootDir>/jest.setup.tsx'],
  testMatch: ['<rootDir>/test/**/*.test.ts?(x)'],
  // Its ES module build is not one Jest can load; the CommonJS one is the same icons.
  moduleNameMapper: { '^lucide-react-native$': require.resolve('lucide-react-native') },
  transformIgnorePatterns: [
    'node_modules/(?!(?:\\.pnpm/[^/]+/node_modules/)?((jest-)?react-native|@react-native(-community)?|expo(nent)?|@expo(nent)?/.*|expo-.*|@expo-google-fonts/.*|react-navigation|@react-navigation/.*|react-native-svg|@lurtia/.*|lucide-react-native|uniwind|marked|@rn-primitives/.*|@gorhom/.*))',
  ],
};

const withLurt = require('@lurtia/lurt-native/jest');

/** jest-expo with what Lurt Native needs, plus what pnpm needs: the packages live under node_modules/.pnpm. */
module.exports = withLurt({
  preset: 'jest-expo',
  testMatch: ['<rootDir>/test/**/*.test.ts?(x)'],
});

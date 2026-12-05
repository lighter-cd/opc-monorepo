/**
 * Jest configuration for WeChat Mini Program testing.
 *
 * The project is native TypeScript, so TS/JS sources are transpiled by
 * `ts-jest` using a CommonJS test tsconfig. Component/page suites use
 * `miniprogram-simulate`, which needs a DOM — hence the `jsdom` environment.
 *
 * `@vant/weapp` ships as ES-module source; it is the one dependency we allow
 * through the transform so simulate can `require` Vant components referenced by
 * `usingComponents` (e.g. `van-icon`). Everything else in `node_modules` is
 * left untransformed for speed.
 */

/** @type {import('jest').Config} */
module.exports = {
  rootDir: '.',
  testEnvironment: 'jsdom',

  // Tests under `*/tests/` subdirectories: `*.test.ts` or `*.spec.ts`.
  testMatch: ['**/tests/**/*.(test|spec).[jt]s'],

  moduleFileExtensions: ['ts', 'js', 'json', 'wxml', 'wxss', 'wxs'],

  transform: {
    '^.+\\.[jt]s$': ['ts-jest', { tsconfig: '<rootDir>/tsconfig.test.json' }]
  },
  // Transpile @vant/weapp (ESM) as well; ignore the rest of node_modules.
  transformIgnorePatterns: ['/node_modules/(?!@vant/weapp/)'],

  // Install the global `wx` mock before each test file loads.
  setupFiles: ['<rootDir>/test/jest.setup.ts'],

  // Third-party build output and generated npm are never unit-tested.
  testPathIgnorePatterns: ['/node_modules/', '/miniprogram_npm/', '/dist/'],

  collectCoverageFrom: [
    'miniprogram/stores/**/*.ts',
    'miniprogram/utils/**/*.ts',
    'miniprogram/services/**/*.ts',
    'miniprogram/components/**/*.ts',
    'miniprogram/pages/**/*.ts',
    '!**/*.d.ts',
    '!**/tests/**'
  ],
  coverageDirectory: '<rootDir>/coverage',

  clearMocks: true
}

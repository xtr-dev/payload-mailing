import { defineConfig } from 'vitest/config'

// Database-test config: every test file boots real Payload instances on the
// database selected by DATABASE_ADAPTER (sqlite by default, postgres or
// mongodb with DATABASE_URI). These tests cover what the mocked unit tests in
// src/ cannot: which of two concurrent runs wins a claim, and what a rolled
// back transaction leaves behind. Run via `pnpm test:db`.
export default defineConfig({
  test: {
    // vitest 5 clears every mock's recorded calls before each test by default. vitest 4
    // did not, and these suites were written for that: a test may assert on calls that a
    // beforeAll hook or an earlier test recorded. Keep the old behaviour.
    clearMocks: false,
    environment: 'node',
    globalSetup: ['./tests/globalSetup.ts'],
    hookTimeout: 120_000,
    include: ['tests/**/*.test.ts'],
    testTimeout: 60_000,
  },
})

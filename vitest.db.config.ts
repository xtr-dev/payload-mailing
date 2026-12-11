import { defineConfig } from 'vitest/config'

// Database-test config: every test file boots real Payload instances on the
// database selected by DATABASE_ADAPTER (sqlite by default, postgres or
// mongodb with DATABASE_URI). These tests cover what the mocked unit tests in
// src/ cannot: which of two concurrent runs wins a claim, and what a rolled
// back transaction leaves behind. Run via `pnpm test:db`.
export default defineConfig({
  test: {
    environment: 'node',
    globalSetup: ['./tests/globalSetup.ts'],
    hookTimeout: 120_000,
    include: ['tests/**/*.test.ts'],
    testTimeout: 60_000,
  },
})

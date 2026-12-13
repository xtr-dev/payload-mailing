import { defineConfig } from 'vitest/config'

// Unit-test config: fast, no database or running Payload app required.
// Scoped to colocated `src/**/*.test.ts` files. The heavier integration and
// e2e suites under `dev/` (which boot Payload/Next) are intentionally excluded
// here and run via the dedicated `test:int` / `test:e2e` scripts.
export default defineConfig({
  test: {
    // vitest 5 clears every mock's recorded calls before each test by default. vitest 4
    // did not, and these suites were written for that: a test may assert on calls that a
    // beforeAll hook or an earlier test recorded. Keep the old behaviour.
    clearMocks: false,
    environment: 'node',
    globals: true,
    include: ['src/**/*.test.ts'],
  },
})

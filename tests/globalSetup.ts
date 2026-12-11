// Vitest wants a file with a default export. The setup itself selects the
// database from DATABASE_ADAPTER / DATABASE_URI and cleans up after the run.
export { globalSetup as default } from '@xtr-dev/payload-tx/testing'

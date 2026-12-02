import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Migrates the test database once, before any test file runs.
    globalSetup: ['src/test/globalSetup.ts'],
    // The database tests share one users table, so test files must not run at the same time.
    fileParallelism: false,
  },
});

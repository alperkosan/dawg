import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    globalSetup: './test/globalSetup.ts',
    testTimeout: 20_000,
    hookTimeout: 60_000,
    fileParallelism: false, // the database in memory has one session for everybody
  },
});

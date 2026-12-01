import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    // Property tests run hundreds of cases. On a busy Windows laptop with all
    // test files in parallel, the 5 s default can trip even though a test
    // takes well under 1 s on its own. Give them room.
    testTimeout: 30_000,
  },
});

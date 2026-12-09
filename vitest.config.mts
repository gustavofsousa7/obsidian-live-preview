import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    testTimeout: 30000,
    // One file at a time, so the timings of test/perf.test.ts are not distorted by the others.
    fileParallelism: false
  }
});

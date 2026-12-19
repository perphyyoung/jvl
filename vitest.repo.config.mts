import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.repo.test.ts'],
    environment: 'node',
    reporters: ['dot'],
    testTimeout: 45000,
    hookTimeout: 45000,
  },
});

import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    exclude: ['**/*.repo.test.ts', 'node_modules/**'],
    environment: 'node',
    reporters: ['dot'],
    testTimeout: 5000,
    hookTimeout: 5000,
  },
});

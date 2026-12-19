import { defineConfig } from '@playwright/test';

// 单 worker 共享同一个 VS Code 实例，避免每个用例重复启动。
const WORKERS = 1;

export default defineConfig({
  testDir: './e2e',
  timeout: 60000,
  workers: WORKERS,
  expect: {
    timeout: 10000,
  },
  reporter: [['list']],
  outputDir: 'test-results',
  use: {
    trace: 'retain-on-failure',
  },
});

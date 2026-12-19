import path from 'node:path';
import { expect, test as base } from '@playwright/test';
import { clearWebviewStorage, launchVSCodeWorker, resetRepoState, type VSCodeWorker } from './e2e-helpers';
import { e2eLog } from './e2e-logger';

export const test = base.extend<{ testSection: void; prepare: void }, { vscodeWorker: VSCodeWorker }>({
  vscodeWorker: [
    // oxlint-disable-next-line no-empty-pattern -- Playwright fixture 必须以对象解构声明
    async ({}, use, workerInfo) => {
      const worker = await launchVSCodeWorker(workerInfo.workerIndex);
      await use(worker);
      await worker.cleanup();
    },
    { scope: 'worker' },
  ],
  testSection: [
    // oxlint-disable-next-line no-empty-pattern -- Playwright fixture 必须以对象解构声明
    async ({}, use, testInfo) => {
      const name = `${path.basename(testInfo.file, '.spec.ts')} › ${testInfo.titlePath.slice(1).join(' › ')}`;
      e2eLog.info(`[e2e] ▶ ${name}`);
      const startedAt = Date.now();
      await use();
      const seconds = ((Date.now() - startedAt) / 1000).toFixed(1);
      if (testInfo.status === 'passed') {
        e2eLog.info(`[e2e] ✓ 通过 ${seconds}s: ${name}`);
      } else {
        const reason = testInfo.errors[0]?.message?.split('\n')[0] ?? '';
        e2eLog.info(`[e2e] ✗ ${testInfo.status} ${seconds}s: ${name}${reason ? ` — ${reason}` : ''}`);
      }
    },
    { scope: 'test', auto: true },
  ],
  prepare: [
    async ({ vscodeWorker }, use) => {
      resetRepoState(vscodeWorker.repo, vscodeWorker.jjConfig);
      await clearWebviewStorage(vscodeWorker.page);
      await use();
    },
    { scope: 'test', auto: true },
  ],
});

export { expect };

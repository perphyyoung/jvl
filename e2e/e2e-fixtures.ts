import path from 'node:path';
import { expect, test as base } from '@playwright/test';
import {
  clearWebviewStorage,
  createTestRepo,
  findWebviewFrame,
  getRepoSeed,
  launchVSCodeWorker,
  openJvlView,
  type VSCodeWorker,
} from './e2e-helpers';
import { e2eLog } from './e2e-logger';

const WORKER_SETUP_TIMEOUT_MS = 60_000;
const FILE_REPO_SETUP_TIMEOUT_MS = 30_000;

async function switchFileRepo(vscodeWorker: VSCodeWorker, file: string): Promise<void> {
  if (vscodeWorker.currentFile === file) {
    return;
  }
  const { page } = vscodeWorker;
  await openJvlView(page);
  const oldRepoName = vscodeWorker.repoName;
  const repoName = path.basename(file, '.spec.ts');
  const repo = await createTestRepo(vscodeWorker.workspace, repoName, vscodeWorker.jjConfig);
  const seed = getRepoSeed(repoName);
  if (seed) {
    await seed(repo, vscodeWorker.jjConfig);
  }
  vscodeWorker.repo = repo;
  vscodeWorker.repoName = repoName;
  vscodeWorker.currentFile = file;
  if (oldRepoName) {
    const reposFrame = await findWebviewFrame(page, 'jvl-repos-root');
    const oldRow = reposFrame.locator('[data-testid="jvl-repo-row"]', { hasText: oldRepoName }).first();
    await expect(oldRow).toBeVisible();
    await oldRow.click({ button: 'right' });
    const menu = reposFrame.locator('[data-testid="jvl-context-menu"]');
    await expect(menu).toBeVisible();
    await menu.locator('[data-testid="menu-item-untrack"]').click();
    await expect(oldRow).toHaveCount(0);
  }
  e2eLog.info(`[e2e] switch repo file=${repoName} root=${repo}`);
  const header = page.locator('.pane-header', { hasText: 'Repositories' }).first();
  await header.locator('[aria-label="Refresh Repositories"]').click();
  const reposFrame = await findWebviewFrame(page, 'jvl-repos-root');
  const row = reposFrame.locator('[data-testid="jvl-repo-row"]', { hasText: repoName }).first();
  await expect(row).toBeVisible();
  await expect(row).toHaveClass(/is-focused/);
}

export const test = base.extend<{ testSection: void; prepare: void }, { vscodeWorker: VSCodeWorker }>({
  vscodeWorker: [
    // oxlint-disable-next-line no-empty-pattern -- Playwright fixture 必须以对象解构声明
    async ({}, use, workerInfo) => {
      const worker = await launchVSCodeWorker(workerInfo.workerIndex);
      await use(worker);
      await worker.cleanup();
    },
    { scope: 'worker', timeout: WORKER_SETUP_TIMEOUT_MS },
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
    async ({ vscodeWorker }, use, testInfo) => {
      await switchFileRepo(vscodeWorker, testInfo.file);
      await clearWebviewStorage(vscodeWorker.page);
      await use();
    },
    { scope: 'test', auto: true, timeout: FILE_REPO_SETUP_TIMEOUT_MS },
  ],
});

export { expect };

import { execFileSync } from 'node:child_process';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { expect, test as base } from './e2e-fixtures';
import { findWebviewFrame, lineHasDecoration, openFileInEditor, showLineHover } from './e2e-helpers';
import { e2eLog } from './e2e-logger';

const HISTORY_COMMIT_COUNT = 11;

const test = base.extend<{ seedHistory: void }>({
  seedHistory: [
    async ({ vscodeWorker, prepare }, use) => {
      void prepare;
      const { repo, jjConfig } = vscodeWorker;
      for (let index = 1; index <= HISTORY_COMMIT_COUNT; index++) {
        await fs.writeFile(path.join(repo, 'a.txt'), `value ${index}\n`);
        execFileSync('jj', ['commit', '-m', `change ${index}`], {
          cwd: repo,
          env: { ...process.env, JJ_CONFIG: jjConfig },
          stdio: 'ignore',
        });
      }
      await fs.writeFile(path.join(repo, 'a.txt'), `value ${HISTORY_COMMIT_COUNT}\nnew line\n`);
      await use();
    },
    { auto: true, timeout: 30_000 },
  ],
});

test('opens line history from hover, pages entries and opens an entry diff', async ({ vscodeWorker }) => {
  const { page, repoName } = vscodeWorker;
  e2eLog.info('[e2e] open file in editor');
  const editor = await openFileInEditor(page, `${repoName}/a.txt`);

  const line = editor
    .locator('.view-line')
    .filter({ hasText: `value ${HISTORY_COMMIT_COUNT}` })
    .first();
  await expect(line).toBeVisible();
  await line.click();
  await page.keyboard.press('End');
  await expect.poll(() => lineHasDecoration(line, `change ${HISTORY_COMMIT_COUNT}`)).toBe(true);

  e2eLog.info('[e2e] open Line History from hover link');
  const hover = await showLineHover(page);
  await expect(hover).toBeVisible();
  const link = hover.getByRole('link', { name: 'Line History' });
  await expect(link).toBeVisible();
  await link.click();

  await expect(page.getByRole('tab', { name: /Line History: a\.txt:1/ })).toBeVisible();
  const historyFrame = await findWebviewFrame(page, 'line-history-root');
  const rows = historyFrame.locator('[data-testid="line-history-row"]');
  await expect(rows).toHaveCount(10);
  await expect(rows.first()).toContainText(`change ${HISTORY_COMMIT_COUNT}`);
  await expect(rows.first()).toContainText(`value ${HISTORY_COMMIT_COUNT}`);

  e2eLog.info('[e2e] load more entries in place');
  const firstRowBox = await rows.first().boundingBox();
  await historyFrame.locator('[data-testid="line-history-more"]').click();
  await expect(rows).toHaveCount(HISTORY_COMMIT_COUNT);
  const afterBox = await rows.first().boundingBox();
  expect(afterBox?.y).toBe(firstRowBox?.y);

  e2eLog.info('[e2e] open entry diff while keeping history tab');
  await rows.first().click();
  await expect(page.getByRole('tab', { name: /a\.txt @/ })).toBeVisible();
  await expect(page.getByRole('tab', { name: /Line History: a\.txt:1/ })).toBeVisible();
});

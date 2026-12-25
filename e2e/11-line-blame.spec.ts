import { execFileSync } from 'node:child_process';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { expect, test as base } from './e2e-fixtures';
import { lineHasDecoration, openFileInEditor, showLineHover } from './e2e-helpers';
import { e2eLog } from './e2e-logger';

const test = base.extend<{ seedLineBlame: void }>({
  seedLineBlame: [
    async ({ vscodeWorker, prepare }, use) => {
      void prepare;
      const { repo, jjConfig } = vscodeWorker;
      await fs.writeFile(path.join(repo, 'a.txt'), 'keep\n');
      execFileSync('jj', ['commit', '-m', 'base change'], {
        cwd: repo,
        env: { ...process.env, JJ_CONFIG: jjConfig },
        stdio: 'ignore',
      });
      await fs.writeFile(path.join(repo, 'a.txt'), 'keep\nnew line\n');
      await use();
    },
    { auto: true, timeout: 30_000 },
  ],
});

test('shows inline line blame and hover link for committed and working-copy lines', async ({ vscodeWorker }) => {
  const { page, repoName } = vscodeWorker;
  e2eLog.info('[e2e] open file in editor');
  const editor = await openFileInEditor(page, `${repoName}/a.txt`);

  const lines = editor.locator('.view-line');
  const committedLine = lines.filter({ hasText: 'keep' }).first();
  await expect(committedLine).toBeVisible();
  await committedLine.click();
  await page.keyboard.press('End');
  await expect.poll(() => lineHasDecoration(committedLine, 'base change')).toBe(true);

  e2eLog.info('[e2e] hover committed line');
  const hover = await showLineHover(page);
  await expect(hover).toBeVisible();
  await expect(hover).toContainText('base change');
  await expect(hover.getByRole('link', { name: 'Line History' })).toBeVisible();

  e2eLog.info('[e2e] working-copy line shows Uncommitted');
  const workingLine = lines.filter({ hasText: 'new line' }).first();
  await workingLine.click();
  await page.keyboard.press('End');
  await expect.poll(() => lineHasDecoration(workingLine, 'Uncommitted')).toBe(true);
});

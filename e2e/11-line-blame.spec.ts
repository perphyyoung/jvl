import { execFileSync } from 'node:child_process';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { expect, test } from './e2e-fixtures';
import { lineHasDecoration, openFileInEditor, registerRepoSeed, showLineHover } from './e2e-helpers';
import { e2eLog } from './e2e-logger';

const REPO_NAME = '11-line-blame';

registerRepoSeed(REPO_NAME, async (repo, jjConfig) => {
  await fs.writeFile(path.join(repo, 'a.txt'), 'old one\nold two\n');
  execFileSync('jj', ['commit', '-m', 'first commit'], {
    cwd: repo,
    env: { ...process.env, JJ_CONFIG: jjConfig },
    stdio: 'ignore',
  });
  await fs.writeFile(path.join(repo, 'a.txt'), 'new one\nnew two\n');
  execFileSync('jj', ['commit', '-m', 'second commit\n\nBODY_MARKER'], {
    cwd: repo,
    env: { ...process.env, JJ_CONFIG: jjConfig },
    stdio: 'ignore',
  });
  await fs.writeFile(path.join(repo, 'a.txt'), 'working one\nnew two\n');
});

test('shows inline line blame, line diff and uncommitted parent details in hover', async ({ vscodeWorker }) => {
  const { page, repoName } = vscodeWorker;
  e2eLog.info('[e2e] open file in editor');
  const editor = await openFileInEditor(page, `${repoName}/a.txt`);
  e2eLog.info('[e2e] file opened');

  const lines = editor.locator('.view-line');
  const workingLine = lines.filter({ hasText: 'working one' }).first();
  await expect(workingLine).toBeVisible();
  await workingLine.click();
  await page.keyboard.press('End');
  e2eLog.info('[e2e] waiting for working-copy blame');
  await expect.poll(() => lineHasDecoration(workingLine, 'Uncommitted')).toBe(true);
  e2eLog.info('[e2e] working-copy blame ready');

  e2eLog.info('[e2e] hover uncommitted line shows parent details and diff');
  const workingHover = await showLineHover(page);
  await expect(workingHover).toBeVisible();
  await expect(workingHover).toContainText('Uncommitted changes');
  await expect(workingHover).toContainText('- new one');
  await expect(workingHover).toContainText('+ working one');
  await expect(workingHover).toContainText('BODY_MARKER');
  await expect(workingHover.getByRole('link', { name: 'Line History' })).toBeVisible();
  await page.keyboard.press('Escape');

  e2eLog.info('[e2e] hover committed line shows line diff and description');
  const committedLine = lines.filter({ hasText: 'new two' }).first();
  await committedLine.click();
  await page.keyboard.press('End');
  await expect.poll(() => lineHasDecoration(committedLine, 'second commit')).toBe(true);
  const committedHover = await showLineHover(page);
  await expect(committedHover).toBeVisible();
  await expect(committedHover).toContainText('- old two');
  await expect(committedHover).toContainText('+ new two');
  await expect(committedHover).toContainText('BODY_MARKER');
  await expect(committedHover.getByRole('link', { name: 'Line History' })).toBeVisible();
  e2eLog.info('[e2e] committed hover verified');
});

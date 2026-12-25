import { promises as fs } from 'node:fs';
import path from 'node:path';
import { expect, test } from './e2e-fixtures';
import { findWebviewFrame, openJvlView } from './e2e-helpers';
import { e2eLog } from './e2e-logger';

test('untracks a working-copy file from the context menu', async ({ vscodeWorker }) => {
  const { page, repo } = vscodeWorker;
  e2eLog.info('[e2e] open JVL view');
  await openJvlView(page);

  const changesFrame = await findWebviewFrame(page, 'jvl-changes-root');
  const fileRow = changesFrame.locator('.change-row.file', { hasText: 'a.txt' });
  await expect(fileRow).toBeVisible();

  e2eLog.info('[e2e] untrack file via context menu');
  await fileRow.click({ button: 'right' });
  await changesFrame.getByRole('menuitem', { name: 'Untrack' }).click();

  await expect(fileRow).toHaveCount(0);
  expect(await fs.readFile(path.join(repo, '.gitignore'), 'utf8')).toContain('/a.txt');
  expect(await fs.readFile(path.join(repo, 'a.txt'), 'utf8')).toBe('a\n');
});

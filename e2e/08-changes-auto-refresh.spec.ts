import { promises as fs } from 'node:fs';
import path from 'node:path';
import { expect, test } from './e2e-fixtures';
import { ensurePaneOpen, findWebviewFrame, openJvlView } from './e2e-helpers';
import { e2eLog } from './e2e-logger';

test('refreshes changes after workspace file changes', async ({ vscodeWorker }) => {
  const { page, repo } = vscodeWorker;
  e2eLog.info('[e2e] open JVL view');
  await openJvlView(page);

  await ensurePaneOpen(page, 'Changes');
  const changesFrame = await findWebviewFrame(page, 'jvl-changes-root');
  const fileRows = changesFrame.locator('.change-row.file');
  await expect(fileRows.first()).toContainText('a.txt');

  e2eLog.info('[e2e] create workspace file and wait for automatic refresh');
  await fs.writeFile(path.join(repo, 'b.txt'), 'b\n');
  await expect(fileRows.filter({ hasText: 'b.txt' })).toBeVisible();
});

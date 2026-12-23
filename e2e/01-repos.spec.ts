import path from 'node:path';
import { expect, test } from './e2e-fixtures';
import { ensurePaneOpen, findWebviewFrame, openJvlView } from './e2e-helpers';
import { e2eLog } from './e2e-logger';

test('renders repositories, changes and jj log views', async ({ vscodeWorker }) => {
  const { page } = vscodeWorker;
  e2eLog.info('[e2e] open JVL view');
  await openJvlView(page);

  const reposFrame = await findWebviewFrame(page, 'jvl-repos-root');
  e2eLog.info('[e2e] assert repository row');
  await expect(reposFrame.locator('[data-testid="jvl-repo-row"]')).toContainText(path.basename(vscodeWorker.repo));

  await ensurePaneOpen(page, 'Changes');
  const changesFrame = await findWebviewFrame(page, 'jvl-changes-root');
  e2eLog.info('[e2e] assert working copy file');
  await expect(changesFrame.locator('[data-testid="jvl-commit-input"]')).toBeVisible();
  await expect(changesFrame.locator('.change-row')).toContainText('a.txt');

  await ensurePaneOpen(page, 'JJ Log');
  const logFrame = await findWebviewFrame(page, 'jvl-log-root');
  e2eLog.info('[e2e] assert log row');
  await expect(logFrame.locator('.log-row').first()).toBeVisible();
  await expect(logFrame.locator('.log-row').last()).toHaveClass(/immutable/);
  await expect(logFrame.locator('.log-row').first()).not.toHaveClass(/immutable/);
});

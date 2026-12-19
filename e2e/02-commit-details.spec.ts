import { execFileSync } from 'node:child_process';
import { expect, test } from './e2e-fixtures';
import { ensurePaneOpen, findWebviewFrame, openJvlView } from './e2e-helpers';
import { e2eLog } from './e2e-logger';

test('opens commit details and saves description', async ({ vscodeWorker }) => {
  const { page } = vscodeWorker;
  e2eLog.info('[e2e] open JVL view');
  await openJvlView(page);

  await ensurePaneOpen(page, 'JJ Log');
  const logFrame = await findWebviewFrame(page, 'jvl-log-root');
  e2eLog.info('[e2e] open commit details from log row');
  await expect(logFrame.locator('.log-row').last()).toContainText('root()');
  await logFrame.locator('.log-row').first().click();

  const detailsFrame = await findWebviewFrame(page, 'jvl-commit-details-root');
  const message = detailsFrame.locator('[data-testid="jvl-commit-details-message"]');
  await expect(message).toBeVisible({ timeout: 15_000 });
  await expect(detailsFrame.locator('[data-testid="jvl-commit-details-file"]')).toContainText('a.txt');

  e2eLog.info('[e2e] edit description and save');
  await message.fill('updated by e2e');
  const saveButton = detailsFrame.locator('[data-testid="jvl-commit-details-save"]');
  await expect(saveButton).toBeEnabled();
  await saveButton.click();
  await expect(saveButton).toHaveText('Saved', { timeout: 15_000 });
  await expect(message).toHaveValue('updated by e2e');

  const description = execFileSync('jj', ['log', '--no-graph', '-r', '@', '-T', 'description'], {
    cwd: vscodeWorker.repo,
    env: { ...process.env, JJ_CONFIG: vscodeWorker.jjConfig },
    encoding: 'utf8',
  }).trim();
  expect(description).toBe('updated by e2e');

  e2eLog.info('[e2e] revert draft');
  await message.fill('temp draft');
  const revertButton = detailsFrame.locator('[data-testid="jvl-commit-details-revert"]');
  await expect(revertButton).toBeEnabled();
  await revertButton.click();
  await expect(message).toHaveValue('updated by e2e');

  e2eLog.info('[e2e] open changed file diff');
  await detailsFrame.locator('[data-testid="jvl-commit-details-file"]').first().click();
  await page.locator('.tab', { hasText: 'a.txt' }).first().waitFor({ state: 'visible', timeout: 15_000 });
});

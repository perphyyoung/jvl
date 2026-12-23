import { expect, test } from './e2e-fixtures';
import { editorContent, ensurePaneOpen, findWebviewFrame, openJvlView } from './e2e-helpers';
import { e2eLog } from './e2e-logger';

test('dismisses context menu by clicking editor content', async ({ vscodeWorker }) => {
  const { page } = vscodeWorker;
  e2eLog.info('[e2e] open JVL view');
  await openJvlView(page);

  await ensurePaneOpen(page, 'Changes');
  const changesFrame = await findWebviewFrame(page, 'jvl-changes-root');
  const fileRow = changesFrame.locator('.change-row.file').first();
  await expect(fileRow).toContainText('a.txt');
  await fileRow.click();
  await page.locator('.tab', { hasText: 'a.txt' }).first().waitFor({ state: 'visible' });

  await ensurePaneOpen(page, 'JJ Log');
  const logFrame = await findWebviewFrame(page, 'jvl-log-root');
  const rows = logFrame.locator('.log-row');
  await expect(rows.first()).toBeVisible();
  const logMenu = logFrame.locator('[data-testid="jvl-context-menu"]');
  const tabsBefore = await page.locator('.tab').allTextContents();

  e2eLog.info('[e2e] dismiss log menu by clicking editor');
  await rows.nth(1).click({ button: 'right' });
  await expect(logMenu).toBeVisible();
  await editorContent(page).click();
  await expect(logMenu).toHaveCount(0);
  await page.waitForTimeout(400);
  expect(await page.locator('.tab').allTextContents()).toEqual(tabsBefore);

  e2eLog.info('[e2e] close log menu with escape');
  await rows.nth(1).click({ button: 'right' });
  await expect(logMenu).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(logMenu).toHaveCount(0);

  e2eLog.info('[e2e] dismiss repos menu by clicking editor');
  await ensurePaneOpen(page, 'Repositories');
  const reposFrame = await findWebviewFrame(page, 'jvl-repos-root');
  const repoRow = reposFrame.locator('.repo-row').first();
  await expect(repoRow).toBeVisible();
  const reposMenu = reposFrame.locator('[data-testid="jvl-context-menu"]');
  await repoRow.click({ button: 'right' });
  await expect(reposMenu).toBeVisible();
  await editorContent(page).click();
  await expect(reposMenu).toHaveCount(0);
});

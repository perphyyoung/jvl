import { execFileSync } from 'node:child_process';
import { expect, test } from './e2e-fixtures';
import { ensurePaneOpen, findWebviewFrame, openJvlView } from './e2e-helpers';
import { e2eLog } from './e2e-logger';

test('shows new child and edit actions on log rows', async ({ vscodeWorker }) => {
  const { page } = vscodeWorker;
  execFileSync('jj', ['commit', '-m', 'base'], {
    cwd: vscodeWorker.repo,
    env: { ...process.env, JJ_CONFIG: vscodeWorker.jjConfig },
    stdio: 'ignore',
  });
  e2eLog.info('[e2e] open JVL view');
  await openJvlView(page);
  await ensurePaneOpen(page, 'JJ Log');
  const logFrame = await findWebviewFrame(page, 'jvl-log-root');
  const rows = logFrame.locator('.log-row');
  await expect(rows.first()).toBeVisible();
  await expect(rows.filter({ hasText: 'base' })).toBeVisible();

  e2eLog.info('[e2e] assert hover and context actions');
  const workingCopyRow = rows.first();
  await workingCopyRow.hover();
  await expect(workingCopyRow.locator('[data-testid="jvl-log-action-newChild"]')).toBeVisible();
  await expect(workingCopyRow.locator('[data-testid="jvl-log-action-edit"]')).toHaveCount(0);

  const mutableRow = rows.nth(1);
  await mutableRow.hover();
  await expect(mutableRow.locator('[data-testid="jvl-log-action-newChild"]')).toBeVisible();
  await expect(mutableRow.locator('[data-testid="jvl-log-action-edit"]')).toBeVisible();

  const menu = logFrame.locator('[data-testid="jvl-context-menu"]');
  await mutableRow.click({ button: 'right' });
  await expect(menu).toBeVisible();
  for (const action of ['newChild', 'edit', 'setBookmark', 'advanceBookmark', 'advanceBookmarkAndUpload', 'upload']) {
    await expect(menu.locator(`[data-testid="menu-item-${action}"]`)).toBeVisible();
  }
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);

  const immutableRow = rows.last();
  await immutableRow.hover();
  await expect(immutableRow.locator('[data-testid="jvl-log-action-newChild"]')).toBeVisible();
  await expect(immutableRow.locator('[data-testid="jvl-log-action-edit"]')).toHaveCount(0);

  await immutableRow.click({ button: 'right' });
  await expect(menu).toBeVisible();
  await expect(menu.locator('[data-testid="menu-item-setBookmark"]')).toBeVisible();
  await expect(menu.locator('[data-testid="menu-item-advanceBookmark"]')).toBeVisible();
  await expect(menu.locator('[data-testid="menu-item-advanceBookmarkAndUpload"]')).toHaveCount(0);
  await expect(menu.locator('[data-testid="menu-item-upload"]')).toHaveCount(0);
  await page.keyboard.press('Escape');
});

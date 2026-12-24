import { execFileSync } from 'node:child_process';
import { expect, test } from './e2e-fixtures';
import { ensurePaneOpen, findWebviewFrame, openJvlView } from './e2e-helpers';
import { e2eLog } from './e2e-logger';

function createCommit(repo: string, jjConfig: string, message: string): void {
  const env = { ...process.env, JJ_CONFIG: jjConfig };
  execFileSync('jj', ['describe', '-m', message], { cwd: repo, env, stdio: 'ignore' });
  execFileSync('jj', ['new'], { cwd: repo, env, stdio: 'ignore' });
}

async function openLog(page: Parameters<typeof openJvlView>[0]) {
  await openJvlView(page);
  await ensurePaneOpen(page, 'JJ Log');
  const logFrame = await findWebviewFrame(page, 'jvl-log-root');
  const rows = logFrame.locator('.log-row');
  await expect(rows.first()).toBeVisible();
  return { logFrame, rows };
}

test('shows hover actions on log rows', async ({ vscodeWorker }) => {
  const { page, repo, jjConfig } = vscodeWorker;
  createCommit(repo, jjConfig, 'hover-base');
  e2eLog.info('[e2e] open JVL view');
  const { rows } = await openLog(page);
  const mutableRow = rows.filter({ hasText: 'hover-base' });
  await expect(mutableRow).toBeVisible();

  const workingCopyRow = rows.first();
  await workingCopyRow.hover();
  await expect(workingCopyRow.locator('[data-testid="jvl-log-action-newChild"]')).toBeVisible();
  await expect(workingCopyRow.locator('[data-testid="jvl-log-action-edit"]')).toHaveCount(0);

  await mutableRow.hover();
  await expect(mutableRow.locator('[data-testid="jvl-log-action-newChild"]')).toBeVisible();
  await expect(mutableRow.locator('[data-testid="jvl-log-action-edit"]')).toBeVisible();

  const immutableRow = rows.last();
  await immutableRow.hover();
  await expect(immutableRow.locator('[data-testid="jvl-log-action-newChild"]')).toBeVisible();
  await expect(immutableRow.locator('[data-testid="jvl-log-action-edit"]')).toHaveCount(0);
});

test('shows context menu actions', async ({ vscodeWorker }) => {
  const { page, repo, jjConfig } = vscodeWorker;
  createCommit(repo, jjConfig, 'menu-base');
  e2eLog.info('[e2e] open JVL view');
  const { logFrame, rows } = await openLog(page);
  const mutableRow = rows.filter({ hasText: 'menu-base' });
  await expect(mutableRow).toBeVisible();

  const menu = logFrame.locator('[data-testid="jvl-context-menu"]');
  await mutableRow.click({ button: 'right' });
  await expect(menu).toBeVisible();
  for (const action of [
    'newChild',
    'edit',
    'setBookmark',
    'advanceBookmark',
    'advanceBookmarkAndUpload',
    'upload',
    'abandon',
  ]) {
    await expect(menu.locator(`[data-testid="menu-item-${action}"]`)).toBeVisible();
  }
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);

  const immutableRow = rows.last();
  await immutableRow.click({ button: 'right' });
  await expect(menu).toBeVisible();
  await expect(menu.locator('[data-testid="menu-item-newChild"]')).toBeVisible();
  await expect(menu.locator('[data-testid="menu-item-setBookmark"]')).toBeVisible();
  await expect(menu.locator('[data-testid="menu-item-advanceBookmark"]')).toBeVisible();
  await expect(menu.locator('[data-testid="menu-item-edit"]')).toHaveCount(0);
  await expect(menu.locator('[data-testid="menu-item-advanceBookmarkAndUpload"]')).toHaveCount(0);
  await expect(menu.locator('[data-testid="menu-item-upload"]')).toHaveCount(0);
  await expect(menu.locator('[data-testid="menu-item-abandon"]')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
});

test('abandons mutable commit from context menu', async ({ vscodeWorker }) => {
  const { page, repo, jjConfig } = vscodeWorker;
  createCommit(repo, jjConfig, 'abandon-target');
  e2eLog.info('[e2e] open JVL view');
  const { logFrame, rows } = await openLog(page);
  const targetRow = rows.filter({ hasText: 'abandon-target' });
  await expect(targetRow).toBeVisible();

  const menu = logFrame.locator('[data-testid="jvl-context-menu"]');
  await targetRow.click({ button: 'right' });
  await expect(menu).toBeVisible();
  e2eLog.info('[e2e] abandon target commit');
  await menu.locator('[data-testid="menu-item-abandon"]').click();
  await expect(targetRow).toHaveCount(0);
  await expect(rows.first()).toBeVisible();
  await expect(rows.last()).toHaveClass(/immutable/);
});

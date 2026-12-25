import { expect, test } from './e2e-fixtures';
import { findWebviewFrame, openJvlView } from './e2e-helpers';
import { e2eLog } from './e2e-logger';

test('toggles openDiffOnClick from the Changes toolbar', async ({ vscodeWorker }) => {
  const { page } = vscodeWorker;
  e2eLog.info('[e2e] open JVL view');
  await openJvlView(page);

  const changesFrame = await findWebviewFrame(page, 'jvl-changes-root');
  const fileRow = changesFrame.locator('.change-row.file').first();
  await expect(fileRow).toContainText('a.txt');
  const header = page.locator('.pane-header').filter({ hasText: 'Changes' }).first();
  const onButton = header.getByRole('button', { name: 'Open Diff on Click (On)' });
  const offButton = header.getByRole('button', { name: 'Open Diff on Click (Off)' });
  await expect(onButton).toBeVisible();
  await expect(header.getByRole('button', { name: 'New Change' })).toHaveCount(0);

  await fileRow.hover();
  await expect(changesFrame.locator('[data-testid="jvl-change-action-openFile"]')).toBeVisible();

  e2eLog.info('[e2e] disable openDiffOnClick from toolbar');
  await onButton.click();
  await expect(offButton).toBeVisible();
  await fileRow.hover();
  await expect(changesFrame.locator('[data-testid="jvl-change-action-openDiff"]')).toBeVisible();
  await expect(changesFrame.locator('[data-testid="jvl-change-action-openFile"]')).toHaveCount(0);

  const menu = changesFrame.locator('[data-testid="jvl-context-menu"]');
  await fileRow.click({ button: 'right' });
  await expect(menu.locator('[data-testid="menu-item-openDiff"]')).toBeVisible();
  await expect(menu.locator('[data-testid="menu-item-openFile"]')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);

  e2eLog.info('[e2e] click row opens working file');
  await fileRow.click();
  const activeTab = page.locator('.tab.active').first();
  await expect(activeTab).toContainText('a.txt');
  await expect(activeTab).not.toContainText('(Working Copy)');

  e2eLog.info('[e2e] enable openDiffOnClick from toolbar');
  await offButton.click();
  await expect(onButton).toBeVisible();
  await fileRow.hover();
  await expect(changesFrame.locator('[data-testid="jvl-change-action-openFile"]')).toBeVisible();
  await expect(changesFrame.locator('[data-testid="jvl-change-action-openDiff"]')).toHaveCount(0);
});

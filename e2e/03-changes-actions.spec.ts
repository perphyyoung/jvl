import { expect, test } from './e2e-fixtures';
import { editorContent, findWebviewFrame, openJvlView } from './e2e-helpers';
import { e2eLog } from './e2e-logger';

test('shows changes row hover icons and context menu', async ({ vscodeWorker }) => {
  const { page } = vscodeWorker;
  e2eLog.info('[e2e] open JVL view');
  await openJvlView(page);

  const changesFrame = await findWebviewFrame(page, 'jvl-changes-root');
  const fileRow = changesFrame.locator('.change-row.file').first();
  await expect(fileRow).toContainText('a.txt');

  e2eLog.info('[e2e] hover actions');
  await fileRow.hover();
  await expect(changesFrame.locator('[data-testid="jvl-change-action-openFile"]')).toBeVisible();
  await expect(changesFrame.locator('[data-testid="jvl-change-action-restore"]')).toBeVisible();

  const menu = changesFrame.locator('[data-testid="jvl-context-menu"]');
  e2eLog.info('[e2e] file context menu');
  await fileRow.click({ button: 'right' });
  await expect(menu).toBeVisible();
  for (const action of ['openFile', 'restore', 'splitAbove', 'splitBelow', 'untrack']) {
    await expect(menu.locator(`[data-testid="menu-item-${action}"]`)).toBeVisible();
  }
  await menu.locator('[data-testid="menu-item-openFile"]').click();
  await page.locator('.tab', { hasText: 'a.txt' }).first().waitFor({ state: 'visible' });
  await expect(menu).toHaveCount(0);

  e2eLog.info('[e2e] click editor dismisses file menu without collapsing group');
  await fileRow.click({ button: 'right' });
  await expect(menu).toBeVisible();
  await editorContent(page).click();
  await expect(menu).toHaveCount(0);
  await expect(fileRow).toBeVisible();

  e2eLog.info('[e2e] group context menu');
  const groupHeader = changesFrame.locator('.group-header').first();
  await groupHeader.click({ button: 'right' });
  await expect(menu.locator('[data-testid="menu-item-abandon"]')).toBeVisible();
  await editorContent(page).click();
  await expect(menu).toHaveCount(0);
});

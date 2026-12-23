import { expect, test } from './e2e-fixtures';
import { findWebviewFrame, openJvlView } from './e2e-helpers';
import { e2eLog } from './e2e-logger';

test('shows changes row hover icons and context menu', async ({ vscodeWorker }) => {
  const { page } = vscodeWorker;
  e2eLog.info('[e2e] open JVL view');
  await openJvlView(page);

  const changesFrame = await findWebviewFrame(page, 'jvl-changes-root');
  const fileRow = changesFrame.locator('.change-row.file').first();
  await expect(fileRow).toContainText('a.txt', { timeout: 15_000 });

  e2eLog.info('[e2e] hover actions');
  await fileRow.hover();
  await expect(changesFrame.locator('[data-testid="jvl-change-action-openFile"]')).toBeVisible();
  await expect(changesFrame.locator('[data-testid="jvl-change-action-restore"]')).toBeVisible();

  e2eLog.info('[e2e] file context menu');
  await fileRow.click({ button: 'right' });
  const menu = changesFrame.locator('[data-testid="jvl-context-menu"]');
  await expect(menu).toBeVisible();
  for (const action of ['openFile', 'restore', 'splitAbove', 'splitBelow', 'untrack']) {
    await expect(menu.locator(`[data-testid="menu-item-${action}"]`)).toBeVisible();
  }
  await menu.locator('[data-testid="menu-item-openFile"]').click();
  await page.locator('.tab', { hasText: 'a.txt' }).first().waitFor({ state: 'visible', timeout: 15_000 });

  e2eLog.info('[e2e] group context menu');
  const groupHeader = changesFrame.locator('.group-header').first();
  await groupHeader.click({ button: 'right' });
  await expect(changesFrame.locator('[data-testid="menu-item-abandon"]')).toBeVisible();
  await page.keyboard.press('Escape');

  e2eLog.info('[e2e] hide and show JVL view without reload');
  await changesFrame.evaluate(() => {
    (globalThis as unknown as { __jvlMarker?: string }).__jvlMarker = 'kept';
  });
  await page.locator('[aria-label="JVL"]').first().click();
  await page.locator('[aria-label="JVL"]').first().click();
  await expect(changesFrame.locator('[data-testid="jvl-changes-root"]')).toBeVisible();
  const marker = await changesFrame.evaluate(() => (globalThis as unknown as { __jvlMarker?: string }).__jvlMarker);
  expect(marker).toBe('kept');
});

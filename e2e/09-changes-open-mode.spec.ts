import { promises as fs } from 'node:fs';
import path from 'node:path';
import { expect, test } from './e2e-fixtures';
import { findWebviewFrame, openJvlView } from './e2e-helpers';
import { e2eLog } from './e2e-logger';

test('opens file on click and swaps hover action when openDiffOnClick is false', async ({ vscodeWorker }) => {
  const { page, workspace } = vscodeWorker;
  e2eLog.info('[e2e] open JVL view');
  await openJvlView(page);

  const changesFrame = await findWebviewFrame(page, 'jvl-changes-root');
  const fileRow = changesFrame.locator('.change-row.file').first();
  await expect(fileRow).toContainText('a.txt');

  await fileRow.hover();
  await expect(changesFrame.locator('[data-testid="jvl-change-action-openFile"]')).toBeVisible();

  e2eLog.info('[e2e] disable openDiffOnClick');
  const settingsDir = path.join(workspace, '.vscode');
  await fs.mkdir(settingsDir, { recursive: true });
  await fs.writeFile(path.join(settingsDir, 'settings.json'), JSON.stringify({ 'jvl.openDiffOnClick': false }));

  await fileRow.hover();
  await expect(changesFrame.locator('[data-testid="jvl-change-action-openDiff"]')).toBeVisible();
  await expect(changesFrame.locator('[data-testid="jvl-change-action-openFile"]')).toHaveCount(0);

  const menu = changesFrame.locator('[data-testid="jvl-context-menu"]');
  await fileRow.click({ button: 'right' });
  await expect(menu.locator('[data-testid="menu-item-openDiff"]')).toBeVisible();
  await expect(menu.locator('[data-testid="menu-item-openFile"]')).toHaveCount(0);
  await page.keyboard.press('Escape');

  e2eLog.info('[e2e] click row opens working file');
  await fileRow.click();
  const activeTab = page.locator('.tab.active').first();
  await expect(activeTab).toContainText('a.txt');
  await expect(activeTab).not.toContainText('(Working Copy)');
});

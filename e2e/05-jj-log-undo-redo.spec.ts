import { expect, test } from './e2e-fixtures';
import { ensurePaneOpen, openJvlView } from './e2e-helpers';
import { e2eLog } from './e2e-logger';

test('shows undo and redo instead of refresh on JJ Log title', async ({ vscodeWorker }) => {
  const { page } = vscodeWorker;
  e2eLog.info('[e2e] open JVL view');
  await openJvlView(page);
  await ensurePaneOpen(page, 'JJ Log');

  const header = page.locator('.pane-header').filter({ hasText: 'JJ Log' }).first();
  await expect(header.locator('[aria-label="Undo"]')).toBeVisible({ timeout: 15_000 });
  await expect(header.locator('[aria-label="Redo"]')).toBeVisible({ timeout: 15_000 });
  await expect(header.locator('[aria-label="Refresh JJ Log"]')).toHaveCount(0);
});

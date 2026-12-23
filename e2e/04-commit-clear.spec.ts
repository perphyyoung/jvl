import { execFileSync } from 'node:child_process';
import { expect, test } from './e2e-fixtures';
import { findWebviewFrame, openJvlView } from './e2e-helpers';
import { e2eLog } from './e2e-logger';

test('clears commit input after commit', async ({ vscodeWorker }) => {
  const { page } = vscodeWorker;
  e2eLog.info('[e2e] open JVL view');
  await openJvlView(page);

  const changesFrame = await findWebviewFrame(page, 'jvl-changes-root');
  const input = changesFrame.locator('[data-testid="jvl-commit-input"]');
  await input.fill('e2e commit message');

  e2eLog.info('[e2e] trigger commit');
  const commitButton = page
    .locator('.pane-header')
    .filter({ hasText: 'Changes' })
    .locator('[aria-label="Commit"]')
    .first();
  await commitButton.click();
  await expect(input).toHaveValue('', { timeout: 15_000 });

  const log = execFileSync('jj', ['log', '--no-graph', '-r', 'mutable()', '-T', 'description ++ "\\n"'], {
    cwd: vscodeWorker.repo,
    env: { ...process.env, JJ_CONFIG: vscodeWorker.jjConfig },
    encoding: 'utf8',
  });
  expect(log).toContain('e2e commit message');
});

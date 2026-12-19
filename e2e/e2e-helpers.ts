import { execFileSync } from 'node:child_process';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { _electron as electron, type ElectronApplication, type Frame, type Page } from '@playwright/test';
import { downloadAndUnzipVSCode, SilentReporter } from '@vscode/test-electron';
import { e2eLog } from './e2e-logger';

const VSCODE_VERSION = '1.145.0';
const FRAME_POLL_MS = 200;

export interface LaunchedVSCode {
  app: ElectronApplication;
  page: Page;
  repo: string;
  jjConfig: string;
  cleanup: () => Promise<void>;
}

export async function launchVSCodeWithRepo(): Promise<LaunchedVSCode> {
  const projectRoot = process.cwd();
  const tmpRoot = path.join(projectRoot, 'tmp');
  await fs.mkdir(tmpRoot, { recursive: true });
  const workspace = await fs.mkdtemp(path.join(tmpRoot, 'e2e-workspace-'));
  const repo = path.join(workspace, 'demo');
  await fs.mkdir(repo, { recursive: true });
  const jjConfig = path.join(tmpRoot, `e2e-jj-config-${path.basename(workspace)}.toml`);
  await fs.writeFile(jjConfig, 'user.name = "E2E"\nuser.email = "e2e@example.com"\n');
  execFileSync('jj', ['git', 'init', '--colocate'], {
    cwd: repo,
    env: { ...process.env, JJ_CONFIG: jjConfig },
    stdio: 'ignore',
  });
  await fs.writeFile(path.join(repo, 'a.txt'), 'a\n');

  const userData = path.join(workspace, 'user-data');
  const extensionsDir = path.join(workspace, 'extensions');
  const settingsDir = path.join(userData, 'User');
  await fs.mkdir(settingsDir, { recursive: true });
  await fs.writeFile(
    path.join(settingsDir, 'settings.json'),
    JSON.stringify(
      {
        'security.workspace.trust.enabled': false,
        'workbench.startupEditor': 'none',
        'workbench.tips.enabled': false,
        'extensions.autoUpdate': false,
        'extensions.autoCheckUpdates': false,
        'update.mode': 'none',
        'git.enabled': false,
        'jvl.detectSubRepositories': false,
      },
      null,
      2,
    ),
  );

  const executablePath =
    process.env.JVL_VSCODE_EXECUTABLE ||
    (await downloadAndUnzipVSCode({ version: VSCODE_VERSION, reporter: new SilentReporter() }));
  e2eLog.info(`[e2e] launch VS Code executable=${executablePath} workspace=${workspace}`);
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined) {
      env[key] = value;
    }
  }
  delete env.ELECTRON_RUN_AS_NODE;
  env.NODE_NO_WARNINGS = '1';
  env.JVL_E2E = '1';
  env.JJ_CONFIG = jjConfig;

  const app = await electron.launch({
    executablePath,
    args: [
      repo,
      `--user-data-dir=${userData}`,
      `--extensions-dir=${extensionsDir}`,
      `--extensionDevelopmentPath=${projectRoot}`,
      '--disable-workspace-trust',
      '--disable-updates',
      '--skip-welcome',
      '--skip-release-notes',
      '--new-window',
      '--no-sandbox',
      '--disable-gpu',
    ],
    env,
  });
  const page = await app.firstWindow({ timeout: 20_000 });
  await page.locator('.monaco-workbench').waitFor({ state: 'visible', timeout: 20_000 });
  e2eLog.info(`[e2e] VS Code ready workspace=${workspace}`);

  return {
    app,
    page,
    repo,
    jjConfig,
    cleanup: async () => {
      await app.close().catch((err: unknown) => {
        e2eLog.debug(`[e2e] close failed: ${String(err)}`);
      });
      await fs.rm(workspace, { recursive: true, force: true }).catch((err: unknown) => {
        e2eLog.debug(`[e2e] cleanup workspace failed: ${String(err)}`);
      });
      await fs.rm(jjConfig, { force: true }).catch((err: unknown) => {
        e2eLog.debug(`[e2e] cleanup jj config failed: ${String(err)}`);
      });
      e2eLog.info(`[e2e] cleanup workspace=${workspace}`);
    },
  };
}

export async function findWebviewFrame(page: Page, testId: string, timeout = 20_000): Promise<Frame> {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    for (const frame of page.frames()) {
      try {
        if ((await frame.locator(`[data-testid="${testId}"]`).count()) > 0) {
          return frame;
        }
      } catch (err: unknown) {
        e2eLog.debug(`[e2e] frame probe failed: ${String(err)}`);
      }
    }
    await page.waitForTimeout(FRAME_POLL_MS);
  }
  throw new Error(`Webview frame containing [data-testid="${testId}"] not found`);
}

export async function ensurePaneOpen(page: Page, title: string): Promise<void> {
  const header = page.locator('.pane-header', { hasText: title }).first();
  await header.waitFor({ state: 'visible', timeout: 20_000 });
  const expanded = await header.getAttribute('aria-expanded');
  if (expanded === 'false') {
    await header.click();
  }
}

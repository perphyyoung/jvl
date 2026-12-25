import { execFileSync } from 'node:child_process';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import {
  _electron as electron,
  expect,
  type ElectronApplication,
  type Frame,
  type Locator,
  type Page,
} from '@playwright/test';
import { downloadAndUnzipVSCode, SilentReporter } from '@vscode/test-electron';
import { e2eLog } from './e2e-logger';

const VSCODE_VERSION = '1.145.0';
const OPERATION_TIMEOUT_MS = 10_000;
const FRAME_POLL_MS = 50;
const FIXED_VSCODE_EXECUTABLE = path.join(
  process.cwd(),
  '.vscode-test',
  `vscode-win32-x64-archive-${VSCODE_VERSION}`,
  'Code.exe',
);

export type RepoSeed = (repo: string, jjConfig: string) => Promise<void> | void;

const repoSeeds = new Map<string, RepoSeed>();

/** Registers fixture-side repository preparation before the extension discovers the repo. */
export function registerRepoSeed(repoName: string, seed: RepoSeed): void {
  repoSeeds.set(repoName, seed);
}

export function getRepoSeed(repoName: string): RepoSeed | undefined {
  return repoSeeds.get(repoName);
}

export interface VSCodeWorker {
  app: ElectronApplication;
  page: Page;
  workspace: string;
  repo: string;
  repoName: string;
  currentFile?: string;
  jjConfig: string;
  cleanup: () => Promise<void>;
}

async function resolveVSCodeExecutable(): Promise<string> {
  const fromEnv = process.env.JVL_VSCODE_EXECUTABLE;
  if (fromEnv) {
    return fromEnv;
  }
  try {
    await fs.access(FIXED_VSCODE_EXECUTABLE);
    return FIXED_VSCODE_EXECUTABLE;
  } catch {
    return downloadAndUnzipVSCode({ version: VSCODE_VERSION, reporter: new SilentReporter() });
  }
}

export async function launchVSCodeWorker(workerIndex: number): Promise<VSCodeWorker> {
  const projectRoot = process.cwd();
  const tmpRoot = path.join(projectRoot, 'tmp');
  await fs.mkdir(tmpRoot, { recursive: true });
  const workspace = await fs.mkdtemp(path.join(tmpRoot, `e2e-workspace-w${workerIndex}-`));
  const jjConfig = path.join(tmpRoot, `e2e-jj-config-${path.basename(workspace)}.toml`);
  await fs.writeFile(jjConfig, 'user.name = "E2E"\nuser.email = "e2e@example.com"\n');

  const profileDir = path.join(tmpRoot, `e2e-profile-w${workerIndex}`);
  await fs.rm(profileDir, { recursive: true, force: true });
  const userData = path.join(profileDir, 'user-data');
  const extensionsDir = path.join(profileDir, 'extensions');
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
        'jvl.detectSubRepositories': true,
      },
      null,
      2,
    ),
  );

  const executablePath = await resolveVSCodeExecutable();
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
      workspace,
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
  const page = await app.firstWindow({ timeout: OPERATION_TIMEOUT_MS });
  await page.locator('.monaco-workbench').waitFor({ state: 'visible', timeout: OPERATION_TIMEOUT_MS });
  e2eLog.info(`[e2e] VS Code ready workspace=${workspace}`);

  return {
    app,
    page,
    workspace,
    repo: '',
    repoName: '',
    jjConfig,
    cleanup: async () => {
      await app.close().catch((err: unknown) => {
        e2eLog.debug(`[e2e] close failed: ${String(err)}`);
      });
      await fs.rm(workspace, { recursive: true, force: true }).catch((err: unknown) => {
        e2eLog.debug(`[e2e] cleanup workspace failed: ${String(err)}`);
      });
      await fs.rm(profileDir, { recursive: true, force: true }).catch((err: unknown) => {
        e2eLog.debug(`[e2e] cleanup profile failed: ${String(err)}`);
      });
      await fs.rm(jjConfig, { force: true }).catch((err: unknown) => {
        e2eLog.debug(`[e2e] cleanup jj config failed: ${String(err)}`);
      });
      e2eLog.info(`[e2e] cleanup workspace=${workspace}`);
    },
  };
}

export async function createTestRepo(workspace: string, repoName: string, jjConfig: string): Promise<string> {
  const repo = path.join(workspace, repoName);
  await fs.mkdir(repo, { recursive: true });
  execFileSync('jj', ['git', 'init', '--colocate'], {
    cwd: repo,
    env: { ...process.env, JJ_CONFIG: jjConfig },
    stdio: 'ignore',
  });
  await fs.writeFile(path.join(repo, 'a.txt'), 'a\n');
  return repo;
}

export async function clearWebviewStorage(page: Page): Promise<void> {
  for (const frame of page.frames()) {
    if (frame === page.mainFrame()) {
      continue;
    }
    try {
      await frame.evaluate(() => {
        try {
          localStorage.clear();
        } catch {
          return;
        }
      });
    } catch (err: unknown) {
      e2eLog.debug(`[e2e] clear storage failed: ${String(err)}`);
    }
  }
}

export async function openJvlView(page: Page): Promise<void> {
  const reposHeader = page.locator('.pane-header', { hasText: 'Repositories' }).first();
  if (await reposHeader.isVisible().catch(() => false)) {
    return;
  }
  await page.locator('[aria-label="JVL"]').first().click();
  await reposHeader.waitFor({ state: 'visible', timeout: OPERATION_TIMEOUT_MS });
}

export async function findWebviewFrame(page: Page, testId: string, timeout = OPERATION_TIMEOUT_MS): Promise<Frame> {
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
  await header.waitFor({ state: 'visible', timeout: OPERATION_TIMEOUT_MS });
  const expanded = await header.getAttribute('aria-expanded');
  if (expanded === 'false') {
    await header.click();
  }
}

export function editorContent(page: Page) {
  return page.locator('.monaco-editor').first();
}

/**
 * Opens a workspace file through VS Code Quick Open. The path is workspace-relative so
 * it uniquely targets the current test repository even when older repo directories remain.
 */
export async function openFileInEditor(page: Page, workspaceRelativePath: string): Promise<Locator> {
  await page.keyboard.press('Control+P');
  const quickInput = page.locator('.quick-input-widget input');
  await quickInput.waitFor({ state: 'visible', timeout: OPERATION_TIMEOUT_MS });
  await quickInput.fill(workspaceRelativePath);
  // The quick-pick row renders filename and parent directory as separate spans without a slash,
  // so wait for the unique row matching the basename instead of the raw path string.
  const row = page.locator('.quick-input-list .monaco-list-row').filter({
    hasText: path.basename(workspaceRelativePath),
  });
  await expect(row).toHaveCount(1);
  await page.keyboard.press('Enter');
  const editor = editorContent(page);
  await expect(editor).toBeVisible();
  return editor;
}

export async function showLineHover(page: Page): Promise<Locator> {
  await page.keyboard.press('Control+K');
  await page.keyboard.press('Control+I');
  return page.getByRole('tooltip');
}

export async function lineHasDecoration(line: Locator, text: string): Promise<boolean> {
  return line.evaluate((element, expected) => {
    const matches = (value: string | null | undefined): boolean => (value ?? '').includes(expected);
    const walk = (node: unknown): boolean => {
      const current = node as {
        nodeType?: number;
        textContent?: string | null;
        childNodes?: ArrayLike<unknown>;
        ownerDocument?: { defaultView?: { getComputedStyle(el: unknown, pseudo?: string): { content?: string } } };
      };
      if (current.nodeType === 3) {
        return matches(current.textContent);
      }
      if (current.nodeType !== 1) {
        return false;
      }
      const style = current.ownerDocument?.defaultView?.getComputedStyle(current, '::after');
      if (matches(style?.content)) {
        return true;
      }
      const children = current.childNodes;
      if (!children) {
        return false;
      }
      for (let index = 0; index < children.length; index++) {
        if (walk(children[index])) {
          return true;
        }
      }
      return false;
    };
    return walk(element);
  }, text);
}

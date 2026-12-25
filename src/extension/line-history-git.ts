import { execFile } from 'node:child_process';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import {
  buildLineHistoryArgs,
  extractLineTexts,
  LINE_HISTORY_MAX_ENTRIES,
  parseLineHistoryOutput,
  type LineHistoryEntry,
} from '../shared/line-history';
import { getLogger } from './logger';

const GIT_LOG_TIMEOUT_MS = 15_000;
const GIT_MAX_BUFFER = 5 * 1024 * 1024;
const GIT_BACKEND_TYPE = 'git';
const GIT_TARGET_FILE = 'git_target';
const REPO_STORE_TYPE_FILE = 'type';

async function isDirectory(target: string): Promise<boolean> {
  try {
    return (await fs.stat(target)).isDirectory();
  } catch (err: unknown) {
    getLogger().debug(`[history] stat failed ${target}: ${String(err)}`);
    return false;
  }
}

/** `.git` for colocated repositories, the store target for jj-only ones. */
export async function resolveGitDir(root: string): Promise<string | undefined> {
  const storeDir = path.join(root, '.jj', 'repo', 'store');
  try {
    const storeType = (await fs.readFile(path.join(storeDir, REPO_STORE_TYPE_FILE), 'utf8')).trim();
    if (storeType && storeType !== GIT_BACKEND_TYPE) {
      return undefined;
    }
  } catch (err: unknown) {
    getLogger().debug(`[history] read store type failed in ${root}: ${String(err)}`);
  }
  try {
    const target = (await fs.readFile(path.join(storeDir, GIT_TARGET_FILE), 'utf8')).trim();
    if (target) {
      const resolved = path.resolve(storeDir, target);
      if (await isDirectory(resolved)) {
        return resolved;
      }
    }
  } catch (err: unknown) {
    getLogger().debug(`[history] read git_target failed in ${root}: ${String(err)}`);
  }
  const colocated = path.join(root, '.git');
  if (await isDirectory(colocated)) {
    return colocated;
  }
  const storeGit = path.join(storeDir, 'git');
  if (await isDirectory(storeGit)) {
    return storeGit;
  }
  return undefined;
}

function runGit(args: readonly string[], cwd: string): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      'git',
      [...args],
      {
        cwd,
        timeout: GIT_LOG_TIMEOUT_MS,
        maxBuffer: GIT_MAX_BUFFER,
        windowsHide: true,
        encoding: 'utf8',
      },
      (error, stdout, stderr) => {
        if (error) {
          const combined = [stderr?.trim(), stdout?.trim()].filter(Boolean).join('\n');
          reject(new Error(combined || error.message));
          return;
        }
        resolve(stdout ?? '');
      },
    );
  });
}

export async function loadLineHistory(options: {
  root: string;
  gitDir: string;
  relativePath: string;
  line: number;
  startSha: string;
  limit?: number;
}): Promise<LineHistoryEntry[]> {
  const stdout = await runGit(
    buildLineHistoryArgs({
      gitDir: options.gitDir,
      filePath: options.relativePath,
      line: options.line,
      startSha: options.startSha,
      limit: options.limit ?? LINE_HISTORY_MAX_ENTRIES,
    }),
    options.root,
  );
  const entries = parseLineHistoryOutput(stdout);
  const texts = extractLineTexts(stdout, options.line);
  for (const entry of entries) {
    entry.text = texts.get(entry.sha);
  }
  return entries;
}

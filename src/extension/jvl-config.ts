import { promises as fs } from 'node:fs';
import path from 'node:path';
import { isWindowsPlatform } from '../shared/runtime-env';
import { getLogger } from './logger';

export const JVL_DIR_NAME = '.jvl';
export const JVL_GITIGNORE_NAME = '.gitignore';
export const JVL_CONFIG_FILE_NAME = 'jvl-config.json';
export const JVL_GITIGNORE_CONTENT = '*\n';
export const JVL_TRACK_REPO_KEY = 'track-repo';

export interface JvlConfig {
  'track-repo': Record<string, boolean>;
}

function emptyConfig(): JvlConfig {
  return { [JVL_TRACK_REPO_KEY]: {} };
}

export function getJvlConfigPath(rootDir: string): string {
  return path.join(rootDir, JVL_DIR_NAME, JVL_CONFIG_FILE_NAME);
}

export function getJvlGitignorePath(rootDir: string): string {
  return path.join(rootDir, JVL_DIR_NAME, JVL_GITIGNORE_NAME);
}

export function normalizeRepoKey(relativePath: string): string {
  let key = path.normalize(relativePath).replace(/\\/g, '/');
  while (key.startsWith('./')) {
    key = key.slice(2);
  }
  return key.replace(/\/+$/, '');
}

export function getRelativeRepoPath(workspaceRoot: string, repoRoot: string): string | undefined {
  const root = path.normalize(workspaceRoot).replace(/\\/g, '/').replace(/\/+$/, '');
  const repo = path.normalize(repoRoot).replace(/\\/g, '/').replace(/\/+$/, '');
  const rootKey = isWindowsPlatform() ? root.toLowerCase() : root;
  const repoKey = isWindowsPlatform() ? repo.toLowerCase() : repo;
  if (repoKey === rootKey || !repoKey.startsWith(`${rootKey}/`)) {
    return undefined;
  }
  const relative = repo.slice(root.length + 1);
  return relative.length > 0 ? relative : undefined;
}

function formatConfig(config: JvlConfig): string {
  const sorted: Record<string, boolean> = {};
  for (const key of Object.keys(config[JVL_TRACK_REPO_KEY]).sort((a, b) => a.localeCompare(b))) {
    sorted[key] = config[JVL_TRACK_REPO_KEY][key];
  }
  return `${JSON.stringify({ [JVL_TRACK_REPO_KEY]: sorted }, null, 2)}\n`;
}

async function readStrict(rootDir: string): Promise<{ status: 'ok' | 'missing' | 'corrupt'; config: JvlConfig }> {
  const configPath = getJvlConfigPath(rootDir);
  try {
    const raw = await fs.readFile(configPath, 'utf8');
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch (err: unknown) {
      getLogger().warn(`[config] invalid JSON ${configPath}: ${String(err)}`);
      return { status: 'corrupt', config: emptyConfig() };
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { status: 'corrupt', config: emptyConfig() };
    }
    const rawMap = (parsed as Record<string, unknown>)[JVL_TRACK_REPO_KEY];
    if (rawMap === undefined) {
      return { status: 'ok', config: emptyConfig() };
    }
    if (!rawMap || typeof rawMap !== 'object' || Array.isArray(rawMap)) {
      return { status: 'corrupt', config: emptyConfig() };
    }
    const trackRepo: Record<string, boolean> = {};
    for (const [rawKey, value] of Object.entries(rawMap as Record<string, unknown>)) {
      if (typeof value !== 'boolean') {
        continue;
      }
      const key = normalizeRepoKey(rawKey);
      if (key.length > 0) {
        trackRepo[key] = value;
      }
    }
    return { status: 'ok', config: { [JVL_TRACK_REPO_KEY]: trackRepo } };
  } catch (err: unknown) {
    const code = (err as NodeJS.ErrnoException | undefined)?.code;
    if (code === 'ENOENT') {
      return { status: 'missing', config: emptyConfig() };
    }
    getLogger().warn(`[config] read failed ${configPath}: ${String(err)}`);
    return { status: 'corrupt', config: emptyConfig() };
  }
}

export async function readJvlConfig(rootDir: string): Promise<JvlConfig> {
  return (await readStrict(rootDir)).config;
}

const locks = new Map<string, Promise<unknown>>();

async function withLock<T>(rootDir: string, task: () => Promise<T>): Promise<T> {
  const key = path.normalize(rootDir).toLowerCase();
  const previous = locks.get(key) ?? Promise.resolve();
  const run = previous
    .catch((err: unknown) => {
      getLogger().debug(`[config] previous lock failed for ${rootDir}: ${String(err)}`);
    })
    .then(task);
  const tail = run.catch((err: unknown) => {
    getLogger().debug(`[config] lock tail failed for ${rootDir}: ${String(err)}`);
  });
  locks.set(key, tail);
  try {
    return await run;
  } finally {
    if (locks.get(key) === tail) {
      locks.delete(key);
    }
  }
}

async function ensureGitignore(rootDir: string): Promise<void> {
  const dir = path.join(rootDir, JVL_DIR_NAME);
  await fs.mkdir(dir, { recursive: true });
  const gitignorePath = getJvlGitignorePath(rootDir);
  try {
    await fs.access(gitignorePath);
  } catch {
    await fs.writeFile(gitignorePath, JVL_GITIGNORE_CONTENT, 'utf8');
  }
}

async function writeAtomic(rootDir: string, config: JvlConfig): Promise<void> {
  await ensureGitignore(rootDir);
  const configPath = getJvlConfigPath(rootDir);
  const content = formatConfig(config);
  const tempPath = `${configPath}.tmp-${Date.now()}`;
  await fs.writeFile(tempPath, content, 'utf8');
  await fs.rename(tempPath, configPath);
}

export async function syncJvlConfig(rootDir: string, discoveredRelativePaths: readonly string[]): Promise<void> {
  await withLock(rootDir, async () => {
    const result = await readStrict(rootDir);
    if (result.status === 'corrupt') {
      getLogger().warn(`[config] skip sync for corrupt config in ${rootDir}`);
      return;
    }
    const next: Record<string, boolean> = { ...result.config[JVL_TRACK_REPO_KEY] };
    for (const relativePath of discoveredRelativePaths) {
      const key = normalizeRepoKey(relativePath);
      if (key.length === 0 || key === '.') {
        continue;
      }
      if (!(key in next)) {
        next[key] = true;
      }
    }
    if (result.status === 'missing' && Object.keys(next).length === 0) {
      return;
    }
    const nextConfig: JvlConfig = { [JVL_TRACK_REPO_KEY]: next };
    const content = formatConfig(nextConfig);
    const current = await fs.readFile(getJvlConfigPath(rootDir), 'utf8').catch((err: unknown) => {
      getLogger().debug(`[config] read current failed in ${rootDir}: ${String(err)}`);
      return undefined;
    });
    if (current === content) {
      await ensureGitignore(rootDir);
      return;
    }
    await writeAtomic(rootDir, nextConfig);
  });
}

export async function untrackRepoConfig(rootDir: string, relativePath: string): Promise<boolean> {
  return withLock(rootDir, async () => {
    const result = await readStrict(rootDir);
    if (result.status === 'corrupt') {
      getLogger().warn(`[config] skip untrack for corrupt config in ${rootDir}`);
      return false;
    }
    const next: JvlConfig = {
      [JVL_TRACK_REPO_KEY]: { ...result.config[JVL_TRACK_REPO_KEY] },
    };
    next[JVL_TRACK_REPO_KEY][normalizeRepoKey(relativePath)] = false;
    await writeAtomic(rootDir, next);
    return true;
  });
}

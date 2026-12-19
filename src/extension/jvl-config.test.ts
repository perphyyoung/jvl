import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  getJvlConfigPath,
  getJvlGitignorePath,
  getRelativeRepoPath,
  JVL_TRACK_REPO_KEY,
  readJvlConfig,
  syncJvlConfig,
  untrackRepoConfig,
} from './jvl-config';

describe('jvl config', () => {
  let root: string;

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'jvl-config-'));
  });

  afterEach(async () => {
    await fs.rm(root, { recursive: true, force: true });
  });

  it('computes POSIX relative keys and skips root/outside paths', () => {
    expect(getRelativeRepoPath('/repo', '/repo/sub/dnote')).toBe('sub/dnote');
    expect(getRelativeRepoPath('/repo', '/repo')).toBeUndefined();
    expect(getRelativeRepoPath('/repo', '/other/dnote')).toBeUndefined();
  });

  it('merges discovered repos without deleting existing entries', async () => {
    await fs.mkdir(path.join(root, '.jvl'), { recursive: true });
    await fs.writeFile(
      getJvlConfigPath(root),
      `${JSON.stringify({ [JVL_TRACK_REPO_KEY]: { alpha: false, stale: true } }, null, 2)}\n`,
    );

    await syncJvlConfig(root, ['beta']);
    await syncJvlConfig(root, []);

    expect(await readJvlConfig(root)).toEqual({
      [JVL_TRACK_REPO_KEY]: { alpha: false, beta: true, stale: true },
    });
    expect(await fs.readFile(getJvlGitignorePath(root), 'utf8')).toBe('*\n');
  });

  it('does not create .jvl when nothing is recorded', async () => {
    await syncJvlConfig(root, []);
    await expect(fs.access(getJvlConfigPath(root))).rejects.toThrow();
  });

  it('skips corrupt config without overwriting it', async () => {
    await fs.mkdir(path.join(root, '.jvl'), { recursive: true });
    const configPath = getJvlConfigPath(root);
    await fs.writeFile(configPath, '{ bad json');

    await syncJvlConfig(root, ['alpha']);
    expect(await untrackRepoConfig(root, 'alpha')).toBe(false);
    expect(await fs.readFile(configPath, 'utf8')).toBe('{ bad json');
  });

  it('untrack sets false and keeps other entries', async () => {
    await syncJvlConfig(root, ['alpha', 'beta']);
    expect(await untrackRepoConfig(root, 'alpha')).toBe(true);
    expect(await readJvlConfig(root)).toEqual({
      [JVL_TRACK_REPO_KEY]: { alpha: false, beta: true },
    });
  });
});

import { execFileSync } from 'node:child_process';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { JjClient } from './jj';
import { loadLineHistory, resolveGitDir } from './line-history-git';

describe('Line History (real jj + git)', () => {
  let root: string;
  let configPath: string;

  beforeEach(async () => {
    const tmpRoot = path.join(process.cwd(), 'tmp');
    await fs.mkdir(tmpRoot, { recursive: true });
    root = await fs.mkdtemp(path.join(tmpRoot, 'jj-history-'));
    configPath = path.join(tmpRoot, `jj-config-${path.basename(root)}.toml`);
    await fs.writeFile(configPath, 'user.name = "Test User"\nuser.email = "test@example.com"\n');
    execFileSync('jj', ['git', 'init', '--colocate'], {
      cwd: root,
      env: { ...process.env, JJ_CONFIG: configPath },
      stdio: 'ignore',
    });
  });

  afterEach(async () => {
    await fs.rm(root, { recursive: true, force: true });
    await fs.rm(configPath, { force: true });
  });

  function createClient(): JjClient {
    return new JjClient(root, { env: { ...process.env, JJ_CONFIG: configPath } });
  }

  it('resolves the colocated git dir and loads line history with line texts', async () => {
    const client = createClient();
    for (let i = 1; i <= 5; i++) {
      await fs.writeFile(path.join(root, 'line.txt'), `value ${i}\n`);
      await client.status();
      await client.commit(`change ${i}`);
    }

    const gitDir = await resolveGitDir(root);
    expect(gitDir).toBe(path.join(root, '.git'));
    const [parent] = await client.getLog('@-', 1, false);
    expect(parent).toBeDefined();
    const entries = await loadLineHistory({
      root,
      gitDir: gitDir ?? '',
      relativePath: 'line.txt',
      line: 1,
      startSha: parent?.commit_id ?? '',
    });
    expect(entries).toHaveLength(5);
    expect(entries[0]).toMatchObject({ author: 'Test User', summary: 'change 5', text: 'value 5' });
    expect(entries[1].summary).toBe('change 4');
    expect(entries[1].text).toBe('value 4');
    expect(entries[entries.length - 1]?.text).toBe('value 1');
  });

  it('resolves a non-colocated jj git store', async () => {
    const plain = await fs.mkdtemp(path.join(process.cwd(), 'tmp', 'jj-history-plain-'));
    try {
      execFileSync('jj', ['git', 'init'], {
        cwd: plain,
        env: { ...process.env, JJ_CONFIG: configPath },
        stdio: 'ignore',
      });
      const gitDir = await resolveGitDir(plain);
      expect(gitDir).toBeDefined();
    } finally {
      await fs.rm(plain, { recursive: true, force: true });
    }
  });
});

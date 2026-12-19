import { execFileSync } from 'node:child_process';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { JjClient, writeIgnoreRules } from './jj';

describe('JjClient (real jj)', () => {
  let root: string;
  let configPath: string;

  beforeEach(async () => {
    const tmpRoot = path.join(process.cwd(), 'tmp');
    await fs.mkdir(tmpRoot, { recursive: true });
    root = await fs.mkdtemp(path.join(tmpRoot, 'jj-smoke-'));
    configPath = path.join(tmpRoot, `jj-config-${path.basename(root)}.toml`);
    await fs.writeFile(configPath, 'user.name = "Test User"\nuser.email = "test@example.com"\n');
    execFileSync('jj', ['git', 'init', '--colocate'], { cwd: root, stdio: 'ignore' });
  });

  afterEach(async () => {
    await fs.rm(root, { recursive: true, force: true });
    await fs.rm(configPath, { force: true });
  });

  function createClient(): JjClient {
    return new JjClient(root, { env: { ...process.env, JJ_CONFIG: configPath } });
  }

  it('reads status/log and commits', async () => {
    const client = createClient();
    await fs.writeFile(path.join(root, 'a.txt'), 'a\n');
    await client.status();

    const current = await client.getCurrentEntry();
    expect(current?.changes?.map((change) => change.path)).toEqual(['a.txt']);

    await client.commit('first');
    const afterCommit = await client.getCurrentEntry();
    expect(afterCommit?.changes ?? []).toEqual([]);

    const log = await client.getLogEntries(0, 20);
    expect(log.some((entry) => entry.description.trim() === 'first')).toBe(true);
    expect(await client.getUnpushedCount()).toBeUndefined();
  });

  it('splits a file into a new commit', async () => {
    const client = createClient();
    await fs.writeFile(path.join(root, 'a.txt'), 'a\n');
    await fs.writeFile(path.join(root, 'b.txt'), 'b\n');
    await client.status();
    await client.commit('two');

    const ancestors = await client.getAncestors(0);
    const target = ancestors.find((entry) => entry.description.trim() === 'two');
    expect(target?.changes?.length).toBe(2);
    if (!target) {
      throw new Error('missing target commit');
    }

    await client.squashFile(target.change_id, 'a.txt', 'above');
    await client.status();
    const [updated] = await client.getLog(target.change_id, 1, true);
    expect(updated.changes?.map((change) => change.path)).toEqual(['b.txt']);
  });

  it('untracks a file after writing ignore rules', async () => {
    const client = createClient();
    await fs.writeFile(path.join(root, 'a.txt'), 'a\n');
    await client.status();

    await writeIgnoreRules(root, ['a.txt']);
    await client.fileUntrack(['a.txt']);

    const current = await client.getCurrentEntry();
    expect(current?.changes?.some((change) => change.path === 'a.txt')).toBe(false);
    expect(await fs.readFile(path.join(root, '.gitignore'), 'utf8')).toContain('/a.txt');
  });
});

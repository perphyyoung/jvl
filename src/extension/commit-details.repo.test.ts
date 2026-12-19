import { execFileSync } from 'node:child_process';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { JjClient } from './jj';

describe('JjClient.describeRevision (real jj)', () => {
  let root: string;
  let configPath: string;

  beforeEach(async () => {
    const tmpRoot = path.join(process.cwd(), 'tmp');
    await fs.mkdir(tmpRoot, { recursive: true });
    root = await fs.mkdtemp(path.join(tmpRoot, 'jj-describe-'));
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

  it('updates description of a committed revision', async () => {
    const client = createClient();
    await fs.writeFile(path.join(root, 'a.txt'), 'a\n');
    await client.status();
    await client.commit('first');

    const log = await client.getLogEntries(0, 20);
    const target = log.find((entry) => entry.description.trim() === 'first');
    expect(target).toBeDefined();
    if (!target) {
      throw new Error('missing target commit');
    }

    await client.describeRevision(target.change_id, 'updated description');
    const [updated] = await client.getLog(target.change_id, 1, true);
    expect(updated.description.trim()).toBe('updated description');
    expect(updated.changes?.map((change) => change.path)).toEqual(['a.txt']);
  });

  it('rejects describing an immutable commit', async () => {
    const client = createClient();
    const [rootCommit] = await client.getLog('root()', 1, true);
    expect(rootCommit?.is_immutable).toBe(true);
    await expect(client.describeRevision(rootCommit.change_id, 'nope')).rejects.toThrow();
  });
});

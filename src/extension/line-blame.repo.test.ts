import { execFileSync } from 'node:child_process';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { JjClient } from './jj';

describe('JjClient.annotateFile (real jj)', () => {
  let root: string;
  let configPath: string;

  beforeEach(async () => {
    const tmpRoot = path.join(process.cwd(), 'tmp');
    await fs.mkdir(tmpRoot, { recursive: true });
    root = await fs.mkdtemp(path.join(tmpRoot, 'jj-blame-'));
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

  it('annotates committed and working-copy lines', async () => {
    const client = createClient();
    await fs.writeFile(path.join(root, 'a.txt'), 'one\ntwo\n');
    await client.status();
    await client.commit('first');
    await fs.writeFile(path.join(root, 'a.txt'), 'one\nchanged\n');
    await client.status();

    const workingCopyId = await client.getWorkingCopyCommitId();
    expect(workingCopyId).toBeTruthy();
    const annotations = await client.annotateFile('a.txt', '@');
    expect(annotations?.map((annotation) => annotation.line)).toEqual([1, 2]);
    expect(annotations?.[0].author).toBeTruthy();
    expect(annotations?.[0].summary).toBe('first');
    expect(annotations?.[0].commitId).not.toBe(workingCopyId);
    expect(annotations?.[1].commitId).toBe(workingCopyId);
  });

  it('limits annotation output to a line window', async () => {
    const client = createClient();
    await fs.writeFile(path.join(root, 'lines.txt'), 'l1\nl2\nl3\n');
    await client.status();

    const annotations = await client.annotateFile('lines.txt', '@', { from: 2, to: 2 });
    expect(annotations?.map((annotation) => annotation.line)).toEqual([2]);
  });

  it('reads commit descriptions and file diffs for committed and working-copy revisions', async () => {
    const client = createClient();
    await fs.writeFile(path.join(root, 'a.txt'), 'old\n');
    await client.status();
    await client.commit('first');
    await fs.writeFile(path.join(root, 'a.txt'), 'new\n');
    await client.status();
    await client.commit('second\n\nBODY_MARKER');

    const [second] = await client.getLog('@-', 1, false);
    expect(second).toBeDefined();
    const commitId = second?.commit_id ?? '';
    expect(await client.getCommitDescription(commitId)).toBe('second\n\nBODY_MARKER');
    const committedDiff = await client.getFileDiff(commitId, 'a.txt');
    expect(committedDiff).toContain('-old');
    expect(committedDiff).toContain('+new');

    await fs.writeFile(path.join(root, 'a.txt'), 'working\n');
    await client.status();
    const workingCopyId = await client.getWorkingCopyCommitId();
    expect(workingCopyId).toBeTruthy();
    const workingDiff = await client.getFileDiff(workingCopyId ?? '', 'a.txt');
    expect(workingDiff).toContain('-new');
    expect(workingDiff).toContain('+working');
    expect(await client.getFileContent(workingCopyId ?? '', 'a.txt')).toBe('working\n');
  });
});

import { execFileSync } from 'node:child_process';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { JjClient } from './jj';

describe('Changes actions (real jj)', () => {
  let root: string;
  let configPath: string;

  beforeEach(async () => {
    const tmpRoot = path.join(process.cwd(), 'tmp');
    await fs.mkdir(tmpRoot, { recursive: true });
    root = await fs.mkdtemp(path.join(tmpRoot, 'jj-changes-actions-'));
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

  async function findEntry(client: JjClient, description: string) {
    const entries = await client.getLogEntries(0, 30);
    return entries.find((entry) => entry.description.trim() === description);
  }

  it('restores working copy and ancestor changes', async () => {
    const client = createClient();
    await fs.writeFile(path.join(root, 'a.txt'), 'a\n');
    await client.status();
    await client.commit('first');
    const first = await findEntry(client, 'first');
    expect(first).toBeDefined();
    if (!first) {
      throw new Error('missing first commit');
    }

    await fs.writeFile(path.join(root, 'a.txt'), 'changed\n');
    await client.status();
    await client.restore(['a.txt']);
    expect(await fs.readFile(path.join(root, 'a.txt'), 'utf8')).toBe('a\n');

    const withTwo = await client.getLog(first.change_id, 1, true);
    expect(withTwo[0]?.changes?.map((change) => change.path)).toEqual(['a.txt']);
    await client.restore(['a.txt'], { changesIn: first.change_id });
    const after = await client.getLog(first.change_id, 1, true);
    expect(after[0]?.changes ?? []).toEqual([]);
  });

  it('squashes selected file into parent and into ancestor', async () => {
    const client = createClient();
    await fs.writeFile(path.join(root, 'a.txt'), 'a\n');
    await client.status();
    await client.commit('first');

    await fs.writeFile(path.join(root, 'a.txt'), 'a2\n');
    await fs.writeFile(path.join(root, 'b.txt'), 'b\n');
    await client.status();
    await client.squashRevision({ revision: '@', paths: ['a.txt'], useDestinationMessage: true });
    const current = await client.getCurrentEntry();
    expect(current?.changes?.map((change) => change.path)).toEqual(['b.txt']);
    const parent = await client.getLog('@-', 1, true);
    expect(parent[0]?.changes?.map((change) => change.path)).toEqual(['a.txt']);

    await client.commit('second');
    const first = await findEntry(client, 'first');
    if (!first) {
      throw new Error('missing first commit');
    }
    await fs.writeFile(path.join(root, 'c.txt'), 'c\n');
    await client.status();
    await client.squashRevision({
      revision: '@',
      into: first.change_id,
      paths: ['c.txt'],
      useDestinationMessage: true,
    });
    const after = await client.getLog(first.change_id, 1, true);
    expect(after[0]?.changes?.map((change) => change.path)).toContain('c.txt');
  });

  it('squashes working copy revision into parent', async () => {
    const client = createClient();
    await fs.writeFile(path.join(root, 'a.txt'), 'a\n');
    await client.status();
    await client.commit('first');
    const first = await findEntry(client, 'first');
    if (!first) {
      throw new Error('missing first commit');
    }
    await fs.writeFile(path.join(root, 'b.txt'), 'b\n');
    await client.status();
    await client.squashRevision({ revision: '@', into: first.change_id });
    const firstAfter = await client.getLog(first.change_id, 1, true);
    expect(firstAfter[0]?.changes?.map((change) => change.path)?.sort()).toEqual(['a.txt', 'b.txt']);
  });

  it('squashes working copy revision into ancestor', async () => {
    const client = createClient();
    await fs.writeFile(path.join(root, 'a.txt'), 'a\n');
    await client.status();
    await client.commit('first');
    await fs.writeFile(path.join(root, 'b.txt'), 'b\n');
    await client.status();
    await client.commit('second');
    const first = await findEntry(client, 'first');
    if (!first) {
      throw new Error('missing first commit');
    }
    await fs.writeFile(path.join(root, 'c.txt'), 'c\n');
    await client.status();
    await client.squashRevision({ revision: '@', into: first.change_id });
    const firstAfter = await client.getLog(first.change_id, 1, true);
    expect(firstAfter[0]?.changes?.map((change) => change.path)).toContain('c.txt');
  });

  it('creates new child and edits revisions', async () => {
    const client = createClient();
    await fs.writeFile(path.join(root, 'a.txt'), 'a\n');
    await client.status();
    await client.commit('first');
    const first = (await client.getLogEntries(0, 20)).find((entry) => entry.description.trim() === 'first');
    if (!first) {
      throw new Error('missing first commit');
    }

    await client.newChild(first.change_id);
    const current = await client.getCurrentEntry();
    expect(current?.parents[0]?.change_id).toBe(first.change_id);

    await client.edit(first.change_id);
    expect((await client.getCurrentEntry())?.change_id).toBe(first.change_id);
  });

  it('sets and advances bookmarks', async () => {
    const client = createClient();
    await fs.writeFile(path.join(root, 'a.txt'), 'a\n');
    await client.status();
    await client.commit('first');
    const first = await findEntry(client, 'first');
    if (!first) {
      throw new Error('missing first commit');
    }

    await client.moveBookmark('feat', first.change_id);
    const withBookmark = await client.getLog(first.change_id, 1, false);
    expect(withBookmark[0]?.bookmarks.map((bookmark) => bookmark.name)).toContain('feat');

    await fs.writeFile(path.join(root, 'b.txt'), 'b\n');
    await client.status();
    await client.commit('second');
    const second = await findEntry(client, 'second');
    if (!second) {
      throw new Error('missing second commit');
    }

    await client.advanceBookmark(second.change_id);
    const advanced = await client.getLog(second.change_id, 1, false);
    expect(advanced[0]?.bookmarks.map((bookmark) => bookmark.name)).toContain('feat');
  });

  it('undoes and redoes repository operations', async () => {
    const client = createClient();
    await fs.writeFile(path.join(root, 'a.txt'), 'a\n');
    await client.status();
    await client.commit('first');
    expect((await client.getCurrentEntry())?.changes ?? []).toEqual([]);

    await client.undo();
    const afterUndo = await client.getCurrentEntry();
    expect(afterUndo?.changes?.map((change) => change.path)).toContain('a.txt');

    await client.redo();
    const afterRedo = await client.getLogEntries(0, 20);
    expect(afterRedo.some((entry) => entry.description.trim() === 'first')).toBe(true);
  });

  it('squashes revision into target and abandons or edits revisions', async () => {
    const client = createClient();
    await fs.writeFile(path.join(root, 'a.txt'), 'a\n');
    await client.status();
    await client.commit('first');
    await fs.writeFile(path.join(root, 'b.txt'), 'b\n');
    await client.status();
    await client.commit('second');

    const first = await findEntry(client, 'first');
    const second = await findEntry(client, 'second');
    if (!first || !second) {
      throw new Error('missing commits');
    }

    await client.squashRevision({ revision: second.change_id, into: first.change_id });
    const firstAfter = await client.getLog(first.change_id, 1, true);
    expect(firstAfter[0]?.description.trim()).toBe('first\n\nsecond');
    expect(firstAfter[0]?.changes?.map((change) => change.path)?.sort()).toEqual(['a.txt', 'b.txt']);

    await client.abandon(first.change_id);
    const abandoned = await client.getLog(first.change_id, 1, false).catch(() => []);
    expect(abandoned.length).toBe(0);

    await fs.writeFile(path.join(root, 'c.txt'), 'c\n');
    await client.status();
    await client.commit('third');
    const third = await findEntry(client, 'third');
    if (!third) {
      throw new Error('missing third commit');
    }
    await client.edit(third.change_id);
    const current = await client.getCurrentEntry();
    expect(current?.change_id).toBe(third.change_id);

    await client.newChange();
    await fs.writeFile(path.join(root, 'c.txt'), 'c2\n');
    await client.status();
    await client.absorb();
    const afterAbsorb = await client.getCurrentEntry();
    expect(afterAbsorb?.changes ?? []).toEqual([]);
  });
});

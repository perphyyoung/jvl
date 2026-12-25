import { promises as fs } from 'node:fs';
import path from 'node:path';
import * as vscode from 'vscode';
import { getRelativeRepoPath, readJvlConfig, syncJvlConfig, untrackRepoConfig } from './jvl-config';
import { isJjRepository, JjClient } from './jj';
import type { JvlLogger } from './logger';
import { isStaleSnapshot } from '../shared/op-heads';
import type { ChangesGroup, ChangesSnapshot, JjLogEntry, LogSnapshot } from '../shared/types';

const WATCH_DEBOUNCE_MS = 150;
const SUMMARY_CONCURRENCY = 2;
const STORAGE_REPOS_KEY = 'jvl.repos';
const STORAGE_LAST_FOCUSED_KEY = 'jvl.lastFocused';
const WORKSPACE_WATCH_PATTERN = '**/*';
const OP_HEADS_WATCH_PATTERN = '.jj/repo/op_heads/heads/*';
const IGNORED_WATCH_DIRS = new Set(['.jj', '.git']);

interface RefreshOptions {
  forceSnapshot?: boolean;
  checkVersion?: boolean;
}

export interface RepoState {
  root: string;
  name: string;
  client: JjClient;
  snapshot?: ChangesSnapshot;
  log?: LogSnapshot;
  version: string;
  lastCommitAt?: string;
  watchers: vscode.Disposable[];
  timer?: ReturnType<typeof setTimeout>;
  pendingRefresh?: RefreshOptions;
  queuedRefresh?: RefreshOptions;
  refreshing?: Promise<void>;
}

function mergeRefreshOptions(previous: RefreshOptions | undefined, next: RefreshOptions): RefreshOptions {
  return {
    forceSnapshot: previous?.forceSnapshot === true || next.forceSnapshot === true,
    checkVersion: previous?.checkVersion === true || next.checkVersion === true,
  };
}

function isIgnoredWatchPath(root: string, filePath: string): boolean {
  const relative = path.relative(root, filePath);
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) {
    return false;
  }
  const firstSegment = relative.split(path.sep)[0];
  return IGNORED_WATCH_DIRS.has(firstSegment);
}

function firstLine(text: string): string {
  return text.split('\n', 1)[0].trim();
}

function shortChangeId(entry: JjLogEntry): string {
  return entry.change_id_shortest ?? entry.change_id.slice(0, 8);
}

function normalizeForCompare(value: string): string {
  return path.normalize(value).replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
}

async function runWithConcurrency<T>(items: readonly T[], limit: number, task: (item: T) => Promise<void>) {
  let index = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (index < items.length) {
      const current = items[index];
      index += 1;
      await task(current);
    }
  });
  await Promise.all(workers);
}

export class RepositoryManager implements vscode.Disposable {
  private readonly _repos = new Map<string, RepoState>();
  private _focusedRoot: string | undefined;
  private _scanChain: Promise<void> = Promise.resolve();
  private _scanning = false;
  private _scanned = false;
  private readonly _onDidChange = new vscode.EventEmitter<void>();
  readonly onDidChange = this._onDidChange.event;

  constructor(
    private readonly _context: vscode.ExtensionContext,
    private readonly _log: JvlLogger,
  ) {}

  get repos(): RepoState[] {
    return [...this._repos.values()];
  }

  get focusedRoot(): string | undefined {
    return this._focusedRoot;
  }

  get focusedRepo(): RepoState | undefined {
    return this._focusedRoot ? this._repos.get(this._focusedRoot) : undefined;
  }

  get scanning(): boolean {
    return this._scanning;
  }

  get scanned(): boolean {
    return this._scanned;
  }

  getRepo(root: string | undefined): RepoState | undefined {
    return root ? this._repos.get(root) : undefined;
  }

  getRepoForFile(filePath: string): RepoState | undefined {
    const normalized = normalizeForCompare(path.resolve(filePath));
    let best: RepoState | undefined;
    let bestLength = -1;
    for (const repo of this._repos.values()) {
      const root = normalizeForCompare(path.resolve(repo.root));
      if (normalized !== root && !normalized.startsWith(`${root}/`)) {
        continue;
      }
      if (root.length > bestLength) {
        best = repo;
        bestLength = root.length;
      }
    }
    return best;
  }

  private getConfig<T>(key: string, defaultValue: T): T {
    return vscode.workspace.getConfiguration('jvl').get<T>(key, defaultValue);
  }

  private createClient(root: string): JjClient {
    return new JjClient(root, {
      binaryPath: this.getConfig('binaryPath', ''),
      timeoutMs: this.getConfig('readTimeoutSeconds', 120) * 1000,
    });
  }

  scan(): Promise<void> {
    this._scanChain = this._scanChain
      .then(() => this.doScan())
      .catch((err: unknown) => {
        this._log.error(`[scan] failed: ${String(err)}`);
      });
    return this._scanChain;
  }

  private async doScan(): Promise<void> {
    this._scanning = true;
    this._onDidChange.fire();
    try {
      const folders = vscode.workspace.workspaceFolders ?? [];
      const ignored = await this.collectIgnored(folders);
      const discovered = new Map<string, string>();

      const addRoot = async (dir: string) => {
        try {
          const real = await fs.realpath(dir);
          const normalized = normalizeForCompare(real);
          if (ignored.has(normalized)) {
            return;
          }
          if (await isJjRepository(real)) {
            discovered.set(real, normalized);
          }
        } catch (err: unknown) {
          this._log.debug(`[scan] skip ${dir}: ${String(err)}`);
        }
      };

      const detectSub = this.getConfig('detectSubRepositories', true);
      for (const folder of folders) {
        const root = folder.uri.fsPath;
        let realRoot = root;
        try {
          realRoot = await fs.realpath(root);
        } catch (err: unknown) {
          this._log.debug(`[scan] realpath failed ${root}: ${String(err)}`);
        }
        await addRoot(realRoot);
        if (!detectSub) {
          continue;
        }
        let entries: import('node:fs').Dirent[];
        try {
          entries = await fs.readdir(realRoot, { withFileTypes: true });
        } catch (err: unknown) {
          this._log.warn(`[scan] failed to list ${realRoot}: ${String(err)}`);
          continue;
        }
        await Promise.all(
          entries
            .filter((entry) => entry.isDirectory() || entry.isSymbolicLink())
            .map((entry) => addRoot(path.join(realRoot, entry.name))),
        );
      }

      const scanPaths = this.getConfig<string[]>('scanRepositories', []);
      for (const raw of scanPaths) {
        const resolved = path.isAbsolute(raw) || folders.length === 0 ? raw : path.resolve(folders[0].uri.fsPath, raw);
        await addRoot(resolved);
      }

      const roots = new Set(discovered.keys());
      for (const [root, repo] of this._repos) {
        if (!roots.has(root)) {
          this.disposeRepo(repo);
          this._repos.delete(root);
        }
      }

      for (const root of roots) {
        if (!this._repos.has(root)) {
          this._repos.set(root, this.createRepoState(root));
        }
      }

      for (const folder of folders) {
        const folderRoot = folder.uri.fsPath;
        const relativePaths: string[] = [];
        for (const root of roots) {
          const relative = getRelativeRepoPath(folderRoot, root);
          if (relative) {
            relativePaths.push(relative);
          }
        }
        await syncJvlConfig(folderRoot, relativePaths).catch((err: unknown) => {
          this._log.warn(`[config] sync failed ${folderRoot}: ${String(err)}`);
        });
      }

      await this._context.workspaceState.update(STORAGE_REPOS_KEY, [...roots]);
      const lastFocused = this._context.workspaceState.get<string>(STORAGE_LAST_FOCUSED_KEY);
      if (!this._focusedRoot || !this._repos.has(this._focusedRoot)) {
        const next = (lastFocused && this._repos.has(lastFocused) ? lastFocused : undefined) ?? [...roots][0];
        this._focusedRoot = next;
        if (next) {
          await this._context.workspaceState.update(STORAGE_LAST_FOCUSED_KEY, next);
        }
      }
      this._scanned = true;
      this._onDidChange.fire();

      await runWithConcurrency([...this._repos.values()], SUMMARY_CONCURRENCY, async (repo) => {
        await this.refreshRepo(repo, { forceSnapshot: true, checkVersion: false }).catch((err: unknown) => {
          this._log.warn(`[refresh] failed for ${repo.root}: ${String(err)}`);
        });
      });
      const focused = this.focusedRepo;
      if (focused) {
        await this.refreshLog(focused).catch((err: unknown) => {
          this._log.warn(`[log] refresh failed for ${focused.root}: ${String(err)}`);
        });
      }
    } finally {
      this._scanning = false;
      this._onDidChange.fire();
    }
  }

  private async collectIgnored(folders: readonly vscode.WorkspaceFolder[]): Promise<Set<string>> {
    const ignored = new Set<string>();
    const add = async (raw: string, base?: string) => {
      const abs = path.isAbsolute(raw) || !base ? raw : path.resolve(base, raw);
      try {
        ignored.add(normalizeForCompare(await fs.realpath(abs)));
      } catch (err: unknown) {
        this._log.debug(`[scan] realpath ignored failed ${abs}: ${String(err)}`);
        ignored.add(normalizeForCompare(abs));
      }
    };
    const configured = this.getConfig<string[]>('ignoredRepositories', []);
    for (const raw of configured) {
      await add(raw, folders[0]?.uri.fsPath);
    }
    for (const folder of folders) {
      const config = await readJvlConfig(folder.uri.fsPath);
      for (const [relative, tracked] of Object.entries(config['track-repo'])) {
        if (!tracked) {
          await add(path.join(folder.uri.fsPath, relative));
        }
      }
    }
    return ignored;
  }

  private createRepoState(root: string): RepoState {
    const repo: RepoState = {
      root,
      name: path.basename(root),
      client: this.createClient(root),
      version: '',
      watchers: [],
    };
    const workspaceWatcher = vscode.workspace.createFileSystemWatcher(
      new vscode.RelativePattern(vscode.Uri.file(root), WORKSPACE_WATCH_PATTERN),
    );
    const scheduleWorkspace = (uri: vscode.Uri) => {
      if (isIgnoredWatchPath(root, uri.fsPath)) {
        return;
      }
      this.scheduleRefresh(repo, { forceSnapshot: true, checkVersion: false });
    };
    workspaceWatcher.onDidChange(scheduleWorkspace);
    workspaceWatcher.onDidCreate(scheduleWorkspace);
    workspaceWatcher.onDidDelete(scheduleWorkspace);
    repo.watchers.push(workspaceWatcher);

    const opHeadsWatcher = vscode.workspace.createFileSystemWatcher(
      new vscode.RelativePattern(vscode.Uri.file(root), OP_HEADS_WATCH_PATTERN),
    );
    const scheduleOpHeads = () => this.scheduleRefresh(repo, { checkVersion: true, forceSnapshot: false });
    opHeadsWatcher.onDidChange(scheduleOpHeads);
    opHeadsWatcher.onDidCreate(scheduleOpHeads);
    opHeadsWatcher.onDidDelete(scheduleOpHeads);
    repo.watchers.push(opHeadsWatcher);
    return repo;
  }

  private scheduleRefresh(repo: RepoState, options: RefreshOptions): void {
    repo.pendingRefresh = mergeRefreshOptions(repo.pendingRefresh, options);
    if (repo.timer) {
      clearTimeout(repo.timer);
    }
    repo.timer = setTimeout(() => {
      repo.timer = undefined;
      const pending = repo.pendingRefresh ?? {};
      repo.pendingRefresh = undefined;
      void this.refreshRepo(repo, pending)
        .then(() => (this._focusedRoot === repo.root ? this.refreshLog(repo) : undefined))
        .catch((err: unknown) => {
          this._log.warn(`[watch] refresh failed for ${repo.root}: ${String(err)}`);
        });
    }, WATCH_DEBOUNCE_MS);
  }

  private disposeRepo(repo: RepoState): void {
    if (repo.timer) {
      clearTimeout(repo.timer);
      repo.timer = undefined;
    }
    repo.pendingRefresh = undefined;
    repo.queuedRefresh = undefined;
    for (const watcher of repo.watchers) {
      watcher.dispose();
    }
    repo.watchers = [];
  }

  async refreshRepo(repo: RepoState, options: RefreshOptions = {}): Promise<void> {
    if (repo.refreshing) {
      repo.queuedRefresh = mergeRefreshOptions(repo.queuedRefresh, options);
      return repo.refreshing;
    }
    const run = (async () => {
      let current: RefreshOptions | undefined = options;
      while (current) {
        await this.refreshRepoInner(repo, current);
        current = repo.queuedRefresh;
        repo.queuedRefresh = undefined;
      }
    })().finally(() => {
      repo.refreshing = undefined;
    });
    repo.refreshing = run;
    return run;
  }

  private async refreshRepoInner(repo: RepoState, options: RefreshOptions): Promise<void> {
    const forceSnapshot = options.forceSnapshot === true;
    const before = await repo.client.getOpHeadsVersion();
    if (
      !forceSnapshot &&
      options.checkVersion === true &&
      repo.snapshot &&
      before &&
      repo.snapshot.version === before
    ) {
      return;
    }
    if (forceSnapshot) {
      await repo.client.status().catch((err: unknown) => {
        this._log.warn(`[jj] status failed for ${repo.root}: ${String(err)}`);
      });
    }
    const version = await repo.client.getOpHeadsVersion();
    const current = await repo.client.getCurrentEntry();
    const depth = this.getConfig('changesDepth', 0);
    const ancestorEntries = await repo.client.getAncestors(depth);
    const unpushed = await repo.client.getUnpushedCount();
    const after = await repo.client.getOpHeadsVersion();
    if (isStaleSnapshot(version, after)) {
      setTimeout(() => {
        void this.refreshRepo(repo, { forceSnapshot: true, checkVersion: false }).catch((err: unknown) => {
          this._log.warn(`[refresh] stale retry failed for ${repo.root}: ${String(err)}`);
        });
      }, WATCH_DEBOUNCE_MS);
      return;
    }

    const workingCopyChanges = current?.changes ?? [];
    const conflictedPaths = workingCopyChanges.filter((change) => change.conflicted).map((change) => change.path);
    const parentMutable = (current?.parents.length ?? 0) > 0 && current?.parents[0]?.is_immutable !== true;
    let hasChild = false;
    try {
      hasChild = (await repo.client.getChildren('@')).length > 0;
    } catch (err: unknown) {
      this._log.debug(`[jj] children failed for ${repo.root}: ${String(err)}`);
    }
    const ancestors: ChangesGroup[] = ancestorEntries
      .filter((entry) => !entry.is_current_working_copy && entry.change_id !== current?.change_id)
      .map((entry, index) => ({
        changeId: entry.change_id,
        commitId: entry.commit_id,
        label: `@-${index + 1} ${shortChangeId(entry)} ${firstLine(entry.description) || '(no description)'}`,
        description: entry.description,
        isWorkingCopy: false,
        isMutable: !entry.is_immutable,
        isEmpty: entry.is_empty,
        canSquash: !entry.is_immutable && (entry.parents?.length ?? 0) > 0 && entry.parents[0]?.is_immutable !== true,
        changes: entry.changes ?? [],
      }));

    const snapshot: ChangesSnapshot = {
      root: repo.root,
      currentEntry: current,
      description: current?.description?.trim() ?? '',
      workingCopyChanges,
      conflictedPaths,
      workingCopyCount: workingCopyChanges.length,
      conflictCount: conflictedPaths.length,
      unpushedCount: unpushed,
      parentMutable,
      hasChild,
      ancestors,
      version,
    };
    repo.snapshot = snapshot;
    repo.version = version;
    repo.lastCommitAt = current?.committer.timestamp;
    this._onDidChange.fire();
  }

  async refreshLog(repo: RepoState, force = false): Promise<void> {
    const version = await repo.client.getOpHeadsVersion();
    if (!force && repo.log && repo.log.version === version) {
      return;
    }
    const remoteDepth = this.getConfig('remoteLogDepth', 10);
    const limit = this.getConfig('logLimit', 200);
    const entries = await repo.client.getLogEntries(remoteDepth, limit);
    repo.log = { root: repo.root, entries, version };
    this._onDidChange.fire();
  }

  async refreshFocused(force = true): Promise<void> {
    const repo = this.focusedRepo;
    if (!repo) {
      return;
    }
    const options: RefreshOptions = force
      ? { forceSnapshot: true, checkVersion: false }
      : { forceSnapshot: false, checkVersion: true };
    await this.refreshRepo(repo, options);
    await this.refreshLog(repo, force);
  }

  async refreshFocusedLog(force = true): Promise<void> {
    const repo = this.focusedRepo;
    if (!repo) {
      return;
    }
    await this.refreshLog(repo, force);
  }

  async refreshAll(force = true): Promise<void> {
    if (this._repos.size === 0) {
      await this.scan();
      return;
    }
    const options: RefreshOptions = force
      ? { forceSnapshot: true, checkVersion: false }
      : { forceSnapshot: false, checkVersion: true };
    await runWithConcurrency([...this._repos.values()], SUMMARY_CONCURRENCY, async (repo) => {
      await this.refreshRepo(repo, options).catch((err: unknown) => {
        this._log.warn(`[refresh] failed for ${repo.root}: ${String(err)}`);
      });
    });
    const focused = this.focusedRepo;
    if (focused) {
      await this.refreshLog(focused, force).catch((err: unknown) => {
        this._log.warn(`[log] refresh failed for ${focused.root}: ${String(err)}`);
      });
    }
    this._onDidChange.fire();
  }

  async setFocused(root: string): Promise<void> {
    if (!this._repos.has(root)) {
      return;
    }
    this._focusedRoot = root;
    await this._context.workspaceState.update(STORAGE_LAST_FOCUSED_KEY, root);
    this._onDidChange.fire();
    await this.refreshFocused(false);
    this._onDidChange.fire();
  }

  async untrackRepository(root: string): Promise<boolean> {
    const repo = this._repos.get(root);
    const targetRoot = repo?.root ?? root;
    const folders = vscode.workspace.workspaceFolders ?? [];
    let folder: vscode.WorkspaceFolder | undefined;
    let relative: string | undefined;
    for (const candidate of folders) {
      const rel = getRelativeRepoPath(candidate.uri.fsPath, targetRoot);
      if (rel) {
        folder = candidate;
        relative = rel;
      }
    }
    if (!folder || !relative) {
      return false;
    }
    const updated = await untrackRepoConfig(folder.uri.fsPath, relative);
    if (!updated) {
      return false;
    }
    if (repo) {
      this.disposeRepo(repo);
      this._repos.delete(targetRoot);
    }
    if (this._focusedRoot === targetRoot) {
      this._focusedRoot = [...this._repos.keys()][0];
      if (this._focusedRoot) {
        await this._context.workspaceState.update(STORAGE_LAST_FOCUSED_KEY, this._focusedRoot);
      }
    }
    await this._context.workspaceState.update(STORAGE_REPOS_KEY, [...this._repos.keys()]);
    this._onDidChange.fire();
    return true;
  }

  dispose(): void {
    for (const repo of this._repos.values()) {
      this.disposeRepo(repo);
    }
    this._repos.clear();
    this._onDidChange.dispose();
  }
}

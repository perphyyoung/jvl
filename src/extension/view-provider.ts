import path from 'node:path';
import * as vscode from 'vscode';
import {
  DEFAULT_REPO_SORT,
  isRepoSortKey,
  REPO_SORT_LABELS,
  REPO_SORT_SHORT_LABELS,
  sortRepos,
} from '../shared/sort-repos';
import type { JvlViewMode, JvlWebviewState, RepoRow, RepoSortKey } from '../shared/types';
import { parseUploadCommand, resolveUploadRevision } from '../shared/upload';
import { openCommitDetails } from './commit-details';
import { writeIgnoreRules } from './jj';
import { getLogger, type LogLevel } from './logger';
import type { OperationFeedback } from './operation-feedback';
import type { RepositoryManager, RepoState } from './repository-manager';
import { beginSquashMessageEdit } from './squash-message';
import { getWebviewHtml } from './webview-html';

function toStringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string' && item.length > 0)
    : [];
}

interface OpenFilePayload {
  root?: string;
  path?: string;
  revision?: string;
  isWorkingCopy?: boolean;
  status?: string;
}

interface SplitFilePayload {
  root?: string;
  path?: string;
  revision?: string;
  placement?: 'above' | 'below';
}

interface UntrackPayload {
  root?: string;
  paths?: string[];
  folder?: string;
}

interface RestorePayload {
  root?: string;
  revision?: string;
  paths?: unknown;
}

interface SquashFilesPayload {
  root?: string;
  revision?: string;
  paths?: unknown;
  target?: 'parent' | 'ancestor' | 'child';
}

interface RevisionPayload {
  root?: string;
  revision?: string;
}

interface SquashRevisionPayload extends RevisionPayload {
  target?: 'parent' | 'ancestor';
}

function isLogLevel(value: unknown): value is LogLevel {
  return value === 'debug' || value === 'info' || value === 'warn' || value === 'error';
}

export class JvlWebviewProvider implements vscode.WebviewViewProvider, vscode.Disposable {
  private _view: vscode.WebviewView | undefined;
  private readonly _disposables: vscode.Disposable[] = [];
  private _seq = 0;
  private _sortKey: RepoSortKey = DEFAULT_REPO_SORT;
  private _viewMode: 'list' | 'tree' = 'list';
  private readonly _drafts = new Map<string, string>();
  private _reloading = false;

  constructor(
    private readonly _manager: RepositoryManager,
    private readonly _extensionUri: vscode.Uri,
    private readonly _mode: JvlViewMode,
    private readonly _feedback: OperationFeedback,
  ) {}

  async resolveWebviewView(webviewView: vscode.WebviewView): Promise<void> {
    this._clearViewDisposables();
    this._view = webviewView;
    webviewView.webview.options = {
      enableScripts: true,
      localResourceRoots: [this._extensionUri],
    };
    this._updateTitle();
    let html: string;
    try {
      html = await getWebviewHtml(
        webviewView.webview,
        this._extensionUri,
        this._mode === 'repos' ? 'JVL Repositories' : this._mode === 'changes' ? 'JVL Changes' : 'JVL Log',
        this._statePayload(),
      );
    } catch (err: unknown) {
      getLogger().error(`[webview] resolve failed for ${this._mode}: ${String(err)}`);
      throw err;
    }
    if (this._view !== webviewView) {
      return;
    }
    webviewView.webview.html = html;
    this._disposables.push(
      webviewView.webview.onDidReceiveMessage((message: unknown) => {
        void this._handleMessage(message).catch((err: unknown) => {
          getLogger().error(`[webview] message failed for ${this._mode}: ${String(err)}`);
          void this._feedback.reportError(err);
        });
      }),
      webviewView.onDidChangeVisibility(() => {
        if (webviewView.visible) {
          this._postInit();
        }
      }),
      webviewView.onDidDispose(() => {
        this._view = undefined;
        this._clearViewDisposables();
      }),
      this._manager.onDidChange(() => {
        this._updateTitle();
        this._postState();
      }),
    );
    this._postInit();
  }

  private _clearViewDisposables(): void {
    for (const disposable of this._disposables) {
      disposable.dispose();
    }
    this._disposables.length = 0;
  }

  private async _handleMessage(raw: unknown): Promise<void> {
    const message = raw as { type?: string; payload?: Record<string, unknown> };
    switch (message.type) {
      case 'ready':
        getLogger().info(`[webview] ready ${this._mode}`);
        this._postInit();
        return;
      case 'log': {
        const level = message.payload?.level;
        const text = message.payload?.message;
        if (typeof text === 'string' && isLogLevel(level)) {
          getLogger().log(level, `[renderer] ${text}`);
        }
        return;
      }
      case 'focusRepository': {
        const root = typeof message.payload?.root === 'string' ? message.payload.root : undefined;
        if (root) {
          await this._manager.setFocused(root);
        }
        return;
      }
      case 'refreshAll':
        await this._feedback.run({ title: 'Refreshing repositories...' }, () => this._manager.scan());
        return;
      case 'refreshChanges':
        await this._feedback.run({ title: 'Refreshing changes...' }, () => this._manager.refreshFocused(true));
        return;
      case 'draft': {
        const root = this._manager.focusedRoot;
        const description = typeof message.payload?.description === 'string' ? message.payload.description : '';
        if (root) {
          this._drafts.set(root, description);
        }
        return;
      }
      case 'commit':
        await this.commitFocused();
        return;
      case 'newChange':
        await this.newChange();
        return;
      case 'newChild':
        await this._newChild((message.payload ?? {}) as RevisionPayload);
        return;
      case 'setBookmark':
        await this._setBookmark((message.payload ?? {}) as RevisionPayload);
        return;
      case 'advanceBookmark':
        await this._advanceBookmark((message.payload ?? {}) as RevisionPayload);
        return;
      case 'advanceBookmarkAndUpload':
        await this._advanceBookmarkAndUpload((message.payload ?? {}) as RevisionPayload);
        return;
      case 'upload':
        await this._upload((message.payload ?? {}) as RevisionPayload);
        return;
      case 'openFile':
        await this._openFile((message.payload ?? {}) as OpenFilePayload);
        return;
      case 'openWorkingFile': {
        const payload = (message.payload ?? {}) as { root?: string; path?: string };
        const repo = this._resolveRepo(payload.root);
        if (repo && payload.path) {
          await vscode.commands.executeCommand('vscode.open', vscode.Uri.file(path.join(repo.root, payload.path)));
        }
        return;
      }
      case 'splitFile':
        await this._splitFile((message.payload ?? {}) as SplitFilePayload);
        return;
      case 'untrack':
        await this._untrack((message.payload ?? {}) as UntrackPayload);
        return;
      case 'restore':
        await this._restore((message.payload ?? {}) as RestorePayload);
        return;
      case 'squashFiles':
        await this._squashFiles((message.payload ?? {}) as SquashFilesPayload);
        return;
      case 'absorb':
        await this._absorb((message.payload ?? {}) as RevisionPayload);
        return;
      case 'abandon':
        await this._abandon((message.payload ?? {}) as RevisionPayload);
        return;
      case 'edit':
        await this._edit((message.payload ?? {}) as RevisionPayload);
        return;
      case 'showDetails': {
        const payload = (message.payload ?? {}) as RevisionPayload;
        const root = payload.root ?? this._manager.focusedRoot;
        const revision = payload.revision ?? '@';
        if (root) {
          await openCommitDetails(root, revision);
        }
        return;
      }
      case 'squashRevision':
        await this._squashRevision((message.payload ?? {}) as SquashRevisionPayload);
        return;
      case 'untrackRepository': {
        const root = typeof message.payload?.root === 'string' ? message.payload.root : undefined;
        if (root) {
          await this._feedback.run({ title: 'Untracking repository...' }, () => this._manager.untrackRepository(root));
        }
        return;
      }
      case 'openCommitDetails': {
        const root = typeof message.payload?.root === 'string' ? message.payload.root : this._manager.focusedRoot;
        const changeId = typeof message.payload?.changeId === 'string' ? message.payload.changeId : undefined;
        if (root && changeId) {
          await openCommitDetails(root, changeId);
        }
        return;
      }
      default:
        return;
    }
  }

  private _resolveRepo(root: string | undefined): RepoState | undefined {
    return this._manager.getRepo(root ?? this._manager.focusedRoot);
  }

  private _ancestorItems(repo: RepoState, revision: string): Array<{ label: string; value: string }> {
    const ancestors = repo.snapshot?.ancestors ?? [];
    let candidates = ancestors;
    if (revision !== '@') {
      const index = ancestors.findIndex((ancestor) => ancestor.changeId === revision);
      candidates =
        index >= 0 ? ancestors.slice(index + 1) : ancestors.filter((ancestor) => ancestor.changeId !== revision);
    }
    return candidates.map((ancestor) => ({ label: ancestor.label, value: ancestor.changeId }));
  }

  private async _restore(payload: RestorePayload): Promise<void> {
    const repo = this._resolveRepo(payload.root);
    const paths = toStringArray(payload.paths);
    const revision = payload.revision ?? '@';
    if (!repo || paths.length === 0) {
      return;
    }
    await this._feedback.run({ title: 'Restoring files...' }, async () => {
      await repo.client.restore(paths, revision === '@' ? {} : { changesIn: revision });
      await this._manager.refreshFocused(true);
    });
  }

  private async _squashFiles(payload: SquashFilesPayload): Promise<void> {
    const repo = this._resolveRepo(payload.root);
    const paths = toStringArray(payload.paths);
    const revision = payload.revision ?? '@';
    if (!repo || paths.length === 0 || !payload.target) {
      return;
    }
    let into: string | undefined;
    if (payload.target === 'ancestor') {
      const items = this._ancestorItems(repo, revision);
      if (items.length === 0) {
        await vscode.window.showInformationMessage('No mutable ancestors to squash into.');
        return;
      }
      const picked = await vscode.window.showQuickPick(items, {
        placeHolder: 'Select which ancestor to squash into',
      });
      if (!picked) {
        return;
      }
      into = picked.value;
    } else if (payload.target === 'child') {
      const children = await repo.client.getChildren(revision);
      if (children.length === 0) {
        const display = revision === '@' ? 'the working copy' : revision;
        await vscode.window.showErrorMessage(`No child commits to squash changes into for ${display}.`);
        return;
      }
      if (children.length === 1) {
        into = children[0];
      } else {
        const picked = await vscode.window.showQuickPick(
          children.map((id) => ({ label: id, value: id })),
          { placeHolder: `Select child commit for ${revision}` },
        );
        if (!picked) {
          return;
        }
        into = picked.value;
      }
    }
    await this._feedback.run({ title: 'Squashing files...' }, async () => {
      await repo.client.squashRevision({ revision, paths, into, useDestinationMessage: true });
      await this._manager.refreshFocused(true);
    });
  }

  private async _squashRevision(payload: SquashRevisionPayload): Promise<void> {
    const repo = this._resolveRepo(payload.root);
    const revision = payload.revision ?? '@';
    const target = payload.target ?? 'parent';
    if (!repo) {
      return;
    }
    const [entry] = await repo.client.getLog(revision, 1, true);
    if (!entry) {
      return;
    }
    let targetRevision: string | undefined;
    if (target === 'parent') {
      if (entry.parents.length === 0) {
        await vscode.window.showErrorMessage('Cannot squash a root revision.');
        return;
      }
      if (entry.parents.length === 1) {
        targetRevision = entry.parents[0].commit_id;
      } else {
        const picked = await vscode.window.showQuickPick(
          entry.parents.map((parent) => ({
            label: parent.change_id.slice(0, 8),
            description: parent.commit_id.slice(0, 12),
            value: parent.commit_id,
          })),
          { placeHolder: 'Select which parent to squash into' },
        );
        if (!picked) {
          return;
        }
        targetRevision = picked.value;
      }
    } else {
      const items = this._ancestorItems(repo, revision);
      if (items.length === 0) {
        await vscode.window.showInformationMessage('No mutable ancestors to squash into.');
        return;
      }
      const picked = await vscode.window.showQuickPick(items, {
        placeHolder: 'Select which ancestor to squash into',
      });
      if (!picked) {
        return;
      }
      targetRevision = picked.value;
    }
    if (!targetRevision) {
      return;
    }
    const [targetEntry] = await repo.client.getLog(targetRevision, 1, false);
    const sourceDescription = entry.description ?? '';
    const targetDescription = targetEntry?.description ?? '';
    if (sourceDescription.trim().length > 0 && targetDescription.trim().length > 0) {
      await beginSquashMessageEdit({
        root: repo.root,
        revision,
        into: targetRevision,
        sourceDescription,
        targetDescription,
      });
      return;
    }
    await this._feedback.run({ title: 'Squashing revision...' }, async () => {
      await repo.client.squashRevision({ revision, into: targetRevision });
      await this._manager.refreshFocused(true);
    });
  }

  private async _absorb(payload: RevisionPayload): Promise<void> {
    const repo = this._resolveRepo(payload.root);
    if (!repo) {
      return;
    }
    await this._feedback.run({ title: 'Absorbing changes...' }, async () => {
      await repo.client.absorb();
      await this._manager.refreshFocused(true);
    });
  }

  private async _abandon(payload: RevisionPayload): Promise<void> {
    const repo = this._resolveRepo(payload.root);
    const revision = payload.revision ?? '@';
    if (!repo) {
      return;
    }
    await this._feedback.run({ title: 'Abandoning change...', notifySuccess: 'Abandoned 1 change.' }, async () => {
      await repo.client.abandon(revision);
      await this._manager.refreshFocused(true);
    });
  }

  private async _edit(payload: RevisionPayload): Promise<void> {
    const repo = this._resolveRepo(payload.root);
    const revision = payload.revision ?? '@';
    if (!repo) {
      return;
    }
    await this._feedback.run({ title: 'Editing commit...' }, async () => {
      await repo.client.edit(revision);
      await this._manager.refreshFocused(true);
    });
  }

  private async _newChild(payload: RevisionPayload): Promise<void> {
    const repo = this._resolveRepo(payload.root);
    const revision = payload.revision ?? '@';
    if (!repo) {
      return;
    }
    await this._feedback.run({ title: 'Creating new commit...' }, async () => {
      await repo.client.newChild(revision);
      await this._manager.refreshFocused(true);
    });
  }

  private async _setBookmark(payload: RevisionPayload): Promise<void> {
    const repo = this._resolveRepo(payload.root);
    const revision = payload.revision ?? '@';
    if (!repo) {
      return;
    }
    const bookmarks = (await repo.client.getBookmarks()).filter((bookmark) => !bookmark.remote);
    const items: Array<vscode.QuickPickItem & { value?: string }> = bookmarks.map((bookmark) => ({
      label: bookmark.name,
      description: 'Move bookmark',
      value: bookmark.name,
    }));
    items.push({ label: 'New bookmark...', description: 'Create a new bookmark' });
    const picked = await vscode.window.showQuickPick(items, {
      placeHolder: 'Select a bookmark to move, or type a new name to create',
    });
    if (!picked) {
      return;
    }
    let name = picked.value;
    if (!name) {
      const input = await vscode.window.showInputBox({ prompt: 'Bookmark name', placeHolder: 'Bookmark name' });
      name = input?.trim();
      if (!name) {
        return;
      }
    }
    await this._feedback.run({ title: `Setting bookmark ${name}...` }, async () => {
      await repo.client.moveBookmark(name, revision);
      await this._manager.refreshFocused(true);
    });
  }

  private async _advanceBookmark(payload: RevisionPayload): Promise<boolean> {
    const repo = this._resolveRepo(payload.root);
    const revision = payload.revision ?? '@';
    if (!repo) {
      return false;
    }
    const ok = await this._feedback.run(
      { title: `Advancing bookmarks to ${revision.substring(0, 8)}...` },
      async () => {
        await repo.client.advanceBookmark(revision);
        await this._manager.refreshFocused(true);
        return true;
      },
    );
    return ok === true;
  }

  private async _advanceBookmarkAndUpload(payload: RevisionPayload): Promise<void> {
    if (!(await this._advanceBookmark(payload))) {
      return;
    }
    await this._upload(payload);
  }

  private async _upload(payload: RevisionPayload): Promise<void> {
    const repo = this._resolveRepo(payload.root);
    if (!repo) {
      return;
    }
    const revision = payload.revision ?? '@';
    const currentEntry = revision === '@' ? await repo.client.getCurrentEntry() : undefined;
    const target = resolveUploadRevision(revision, currentEntry);
    const configCommand = vscode.workspace
      .getConfiguration('jvl', vscode.Uri.file(repo.root))
      .get<string>('uploadCommand');
    const customCommand = (configCommand ?? '').trim();
    const { subcommand, args } = parseUploadCommand(customCommand);
    const displayRev = target.length > 12 ? target.substring(0, 8) : target;
    await this._feedback.run(
      {
        title: `Uploading revision ${displayRev}...`,
        progress: 'notification',
        notifySuccess: 'Upload successful',
        logFailure: false,
        onError: async (err: unknown) => {
          getLogger().warn(`[jj] upload failed in ${repo.root}: ${String(err)}`);
          const configure = 'Configure Upload...';
          const selection = await vscode.window.showErrorMessage(
            `Upload failed: ${String(err)}`,
            ...(customCommand ? [] : [configure]),
          );
          if (selection === configure) {
            await vscode.commands.executeCommand('workbench.action.openSettings', 'jvl.uploadCommand');
          }
        },
      },
      async () => {
        await repo.client.upload(subcommand, args, target);
        await this._manager.refreshFocused(true);
      },
    );
  }

  private _openDiffOnClick(): boolean {
    return vscode.workspace.getConfiguration('jvl').get<boolean>('openDiffOnClick', true);
  }

  refreshState(): void {
    this._postState();
  }

  private _statePayload(): JvlWebviewState {
    const focusedRoot = this._manager.focusedRoot;
    const focusedRepo = this._manager.focusedRepo;
    const rows: RepoRow[] = this._manager.repos.map((repo) => ({
      root: repo.root,
      name: repo.name,
      changeCount: repo.snapshot?.workingCopyCount,
      conflictCount: repo.snapshot?.conflictCount ?? 0,
      unpushedCount: repo.snapshot?.unpushedCount,
      lastCommitAt: repo.lastCommitAt,
      isFocused: repo.root === focusedRoot,
    }));
    const repos = sortRepos(rows, this._sortKey);
    return {
      mode: this._mode,
      repos,
      focusedRoot,
      changes: focusedRepo?.snapshot,
      log: focusedRepo?.log,
      draft: focusedRoot ? (this._drafts.get(focusedRoot) ?? '') : '',
      viewMode: this._viewMode,
      openDiffOnClick: this._openDiffOnClick(),
      reposLoading: this._reloading || this._manager.scanning || !this._manager.scanned,
      loading: this._manager.scanning || Boolean(focusedRepo?.refreshing),
      sortKey: this._sortKey,
      seq: ++this._seq,
    };
  }

  private _postInit(): void {
    this._updateTitle();
    this._post({ type: 'init', payload: this._statePayload() });
  }

  private _postState(): void {
    this._post({ type: 'state', payload: this._statePayload() });
  }

  private _post(message: unknown): void {
    if (this._view) {
      void this._view.webview.postMessage(message);
    }
  }

  private _updateTitle(): void {
    if (!this._view) {
      return;
    }
    const focused = this._manager.focusedRepo;
    if (this._mode === 'repos') {
      this._view.title = 'Repositories';
      this._view.description = REPO_SORT_SHORT_LABELS[this._sortKey];
    } else if (this._mode === 'changes') {
      this._view.title = focused ? `Changes (${focused.name})` : 'Changes';
    } else {
      this._view.title = focused ? `JJ Log (${focused.name})` : 'JJ Log';
    }
  }

  async pickSort(arg?: unknown): Promise<void> {
    let key: RepoSortKey | undefined = isRepoSortKey(arg) ? arg : undefined;
    if (!key) {
      const picked = await vscode.window.showQuickPick(
        (Object.keys(REPO_SORT_LABELS) as RepoSortKey[]).map((value) => ({
          label: REPO_SORT_LABELS[value],
          value,
        })),
        { placeHolder: 'Sort repositories by…' },
      );
      key = picked?.value;
    }
    if (!key) {
      return;
    }
    this._sortKey = key;
    this._updateTitle();
    this._postState();
  }

  async setViewMode(mode: 'list' | 'tree'): Promise<void> {
    this._viewMode = mode;
    await vscode.commands.executeCommand('setContext', 'jvl.changesViewAsTree', mode === 'tree');
    this._postState();
  }

  async commitFocused(): Promise<void> {
    const repo = this._manager.focusedRepo;
    if (!repo) {
      return;
    }
    const snapshot = repo.snapshot;
    if (!snapshot || snapshot.workingCopyCount === 0) {
      await vscode.window.showInformationMessage('Empty commits are not allowed.');
      return;
    }
    const description = this._drafts.get(repo.root) ?? snapshot.description ?? '';
    await this._feedback.run({ title: 'Committing...', progress: 'source-control' }, async () => {
      await repo.client.commit(description);
      this._drafts.delete(repo.root);
      this._postState();
      await this._manager.refreshFocused(true);
    });
  }

  async newChange(): Promise<void> {
    const repo = this._manager.focusedRepo;
    if (!repo) {
      return;
    }
    await this._feedback.run({ title: 'Creating new change...' }, async () => {
      await repo.client.newChange();
      this._drafts.delete(repo.root);
      this._postState();
      await this._manager.refreshFocused(true);
    });
  }

  private _contentUri(root: string, revision: string, filePath: string): vscode.Uri {
    return vscode.Uri.from({
      scheme: 'jvl-view',
      path: `/${filePath.replace(/\\/g, '/')}`,
      query: new URLSearchParams({ root, rev: revision }).toString(),
    });
  }

  private async _openFile(payload: OpenFilePayload): Promise<void> {
    const root = payload.root ?? this._manager.focusedRoot;
    const filePath = payload.path;
    const revision = payload.revision ?? '@';
    if (!root || !filePath) {
      return;
    }
    const isWorkingCopy = payload.isWorkingCopy ?? revision === '@';
    const left = this._contentUri(root, isWorkingCopy ? '@-' : `parents(${revision})`, filePath);
    const right = isWorkingCopy
      ? payload.status === 'deleted'
        ? this._contentUri(root, 'empty', filePath)
        : vscode.Uri.file(path.join(root, filePath))
      : this._contentUri(root, revision, filePath);
    const title = `${filePath} (${isWorkingCopy ? 'Working Copy' : revision})`;
    await vscode.commands.executeCommand('vscode.diff', left, right, title);
  }

  private async _splitFile(payload: SplitFilePayload): Promise<void> {
    const root = payload.root ?? this._manager.focusedRoot;
    const filePath = payload.path;
    const revision = payload.revision ?? '@';
    if (!root || !filePath) {
      return;
    }
    const repo = this._manager.getRepo(root);
    const snapshot = repo?.snapshot;
    if (!repo || !snapshot) {
      return;
    }
    const isWorkingCopy = revision === '@' || revision === snapshot.currentEntry?.change_id;
    const changes = isWorkingCopy
      ? snapshot.workingCopyChanges
      : snapshot.ancestors.find((group) => group.changeId === revision)?.changes;
    if (!changes || changes.length <= 1) {
      await vscode.window.showInformationMessage('This commit has only one file, so there is nothing to split.');
      return;
    }
    const targetRevision = isWorkingCopy ? '@' : revision;
    const placement = payload.placement === 'below' ? 'below' : 'above';
    await this._feedback.run({ title: 'Splitting file...' }, async () => {
      await repo.client.squashFile(targetRevision, filePath, placement);
      await this._manager.refreshFocused(true);
    });
  }

  private async _untrack(payload: UntrackPayload): Promise<void> {
    const root = payload.root ?? this._manager.focusedRoot;
    const paths = (payload.paths ?? []).filter((value) => typeof value === 'string' && value.length > 0);
    if (!root || paths.length === 0) {
      return;
    }
    const repo = this._manager.getRepo(root);
    if (!repo) {
      return;
    }
    await this._feedback.run({ title: 'Untracking files...' }, async () => {
      await writeIgnoreRules(root, paths, payload.folder);
      await repo.client.fileUntrack(paths);
      await this._manager.refreshFocused(true);
    });
  }

  dispose(): void {
    this._clearViewDisposables();
  }
}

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
import { openCommitDetails } from './commit-details';
import { writeIgnoreRules } from './jj';
import { getLogger, type LogLevel } from './logger';
import type { RepositoryManager } from './repository-manager';
import { getWebviewHtml } from './webview-html';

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
  ) {}

  async resolveWebviewView(webviewView: vscode.WebviewView): Promise<void> {
    this._view = webviewView;
    webviewView.webview.options = {
      enableScripts: true,
      localResourceRoots: [this._extensionUri],
    };
    this._updateTitle();
    try {
      webviewView.webview.html = await getWebviewHtml(
        webviewView.webview,
        this._extensionUri,
        this._mode === 'repos' ? 'JVL Repositories' : this._mode === 'changes' ? 'JVL Changes' : 'JVL Log',
        this._statePayload(),
      );
    } catch (err: unknown) {
      getLogger().error(`[webview] resolve failed for ${this._mode}: ${String(err)}`);
      throw err;
    }
    this._disposables.push(
      webviewView.webview.onDidReceiveMessage((message: unknown) => {
        void this._handleMessage(message).catch((err: unknown) => {
          getLogger().error(`[webview] message failed for ${this._mode}: ${String(err)}`);
          void vscode.window.showErrorMessage(`JVL: ${String(err)}`);
        });
      }),
      webviewView.onDidChangeVisibility(() => {
        if (webviewView.visible) {
          this._postInit();
        }
      }),
      webviewView.onDidDispose(() => {
        this._view = undefined;
      }),
      this._manager.onDidChange(() => {
        this._updateTitle();
        this._postState();
      }),
    );
    this._postInit();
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
        await this._manager.scan();
        return;
      case 'refreshChanges':
        await this._manager.refreshFocused(true);
        return;
      case 'refreshLog':
        await this._manager.refreshFocusedLog(true);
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
      case 'openFile':
        await this._openFile((message.payload ?? {}) as OpenFilePayload);
        return;
      case 'splitFile':
        await this._splitFile((message.payload ?? {}) as SplitFilePayload);
        return;
      case 'untrack':
        await this._untrack((message.payload ?? {}) as UntrackPayload);
        return;
      case 'untrackRepository': {
        const root = typeof message.payload?.root === 'string' ? message.payload.root : undefined;
        if (root) {
          await this._manager.untrackRepository(root);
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
    await vscode.window.withProgress({ location: vscode.ProgressLocation.SourceControl, title: 'Committing...' }, () =>
      repo.client.commit(description),
    );
    this._drafts.delete(repo.root);
    await this._manager.refreshFocused(true);
  }

  async newChange(): Promise<void> {
    const repo = this._manager.focusedRepo;
    if (!repo) {
      return;
    }
    await repo.client.newChange();
    this._drafts.delete(repo.root);
    await this._manager.refreshFocused(true);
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
    await repo.client.squashFile(targetRevision, filePath, placement);
    await this._manager.refreshFocused(true);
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
    await writeIgnoreRules(root, paths, payload.folder);
    await repo.client.fileUntrack(paths);
    await this._manager.refreshFocused(true);
  }

  dispose(): void {
    for (const disposable of this._disposables) {
      disposable.dispose();
    }
    this._disposables.length = 0;
  }
}

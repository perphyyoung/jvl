import path from 'node:path';
import * as vscode from 'vscode';
import {
  buildCommitDetailsFragment,
  COMMIT_DETAILS_AUTHORITY,
  COMMIT_DETAILS_SCHEME,
  parseCommitDetailsFragment,
  resolveCommitDetailsDraft,
} from '../shared/commit-details';
import { CommitDetailsMessageSchema } from '../shared/schemas';
import type { CommitDetailsState, JjLogEntry } from '../shared/types';
import { getLogger } from './logger';
import type { RepositoryManager, RepoState } from './repository-manager';
import { getWebviewHtml } from './webview-html';

export const COMMIT_DETAILS_VIEW_TYPE = 'jvl.commitDetailsEditor';

const REFRESH_DEBOUNCE_MS = 150;

function isCanceledError(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err);
  return /^Canceled\b/i.test(message);
}

interface CommitDetailsSession {
  document: JvlCommitDocument;
  panel: vscode.WebviewPanel;
  repo: RepoState;
  entry: JjLogEntry;
  draft: string;
  persisted: string;
  saving: boolean;
  error?: string;
  seq: number;
  refreshTimer?: ReturnType<typeof setTimeout>;
  disposables: vscode.Disposable[];
  disposed: boolean;
}

export class JvlCommitDocument implements vscode.CustomDocument {
  constructor(
    readonly uri: vscode.Uri,
    readonly changeId: string,
    readonly repoRoot: string,
  ) {}

  dispose(): void {}
}

export async function openCommitDetails(root: string, changeId: string): Promise<void> {
  const title = changeId === '@' ? '@' : changeId.slice(0, 8);
  const uri = vscode.Uri.from({
    scheme: COMMIT_DETAILS_SCHEME,
    authority: COMMIT_DETAILS_AUTHORITY,
    path: `/${title}`,
    fragment: buildCommitDetailsFragment({ changeId, repoRoot: root }),
  });
  let targetColumn = vscode.ViewColumn.Active;
  for (const group of vscode.window.tabGroups.all) {
    const hasDetails = group.tabs.some(
      (tab) => tab.input instanceof vscode.TabInputCustom && tab.input.viewType === COMMIT_DETAILS_VIEW_TYPE,
    );
    if (hasDetails) {
      targetColumn = group.viewColumn;
      break;
    }
  }
  await vscode.commands.executeCommand('vscode.openWith', uri, COMMIT_DETAILS_VIEW_TYPE, {
    preview: true,
    preserveFocus: true,
    viewColumn: targetColumn,
  });
}

export class CommitDetailsEditorProvider implements vscode.CustomEditorProvider<JvlCommitDocument>, vscode.Disposable {
  private readonly _onDidChangeCustomDocument = new vscode.EventEmitter<
    vscode.CustomDocumentEditEvent<JvlCommitDocument>
  >();
  readonly onDidChangeCustomDocument = this._onDidChangeCustomDocument.event;
  private readonly _sessions = new Map<string, CommitDetailsSession>();

  constructor(
    private readonly _manager: RepositoryManager,
    private readonly _extensionUri: vscode.Uri,
  ) {}

  openCustomDocument(uri: vscode.Uri): JvlCommitDocument {
    const target = parseCommitDetailsFragment(uri.fragment);
    if (!target) {
      throw new Error(`Invalid commit details URI: ${uri.toString()}`);
    }
    return new JvlCommitDocument(uri, target.changeId, target.repoRoot);
  }

  async resolveCustomEditor(
    document: JvlCommitDocument,
    panel: vscode.WebviewPanel,
    _token: vscode.CancellationToken,
  ): Promise<void> {
    const repo = this._manager.getRepo(document.repoRoot);
    if (!repo) {
      getLogger().warn(`[details] repository not found ${document.repoRoot}`);
      panel.dispose();
      return;
    }
    let entry: JjLogEntry | undefined;
    try {
      const entries = await repo.client.getLog(document.changeId, 1, true);
      entry = entries[0];
    } catch (err: unknown) {
      getLogger().warn(`[details] load failed for ${document.changeId}: ${String(err)}`);
      panel.dispose();
      return;
    }
    if (!entry) {
      getLogger().warn(`[details] commit not found ${document.changeId}`);
      panel.dispose();
      return;
    }

    const key = document.uri.toString();
    const existing = this._sessions.get(key);
    if (existing) {
      this._disposeSession(existing);
    }

    panel.webview.options = {
      enableScripts: true,
      localResourceRoots: [this._extensionUri],
    };
    const persisted = entry.description.trim();
    const session: CommitDetailsSession = {
      document,
      panel,
      repo,
      entry,
      draft: persisted,
      persisted,
      saving: false,
      seq: 0,
      disposables: [],
      disposed: false,
    };
    this._sessions.set(key, session);

    session.disposables.push(
      panel.webview.onDidReceiveMessage((raw: unknown) => {
        void this._handleMessage(session, raw).catch((err: unknown) => {
          if (isCanceledError(err)) {
            getLogger().debug(`[details] message canceled for ${document.changeId}`);
            return;
          }
          getLogger().error(`[details] message failed for ${document.changeId}: ${String(err)}`);
        });
      }),
      this._manager.onDidChange(() => {
        this._scheduleRefresh(session);
      }),
      panel.onDidDispose(() => {
        this._disposeSession(session);
      }),
    );

    panel.webview.html = await getWebviewHtml(
      panel.webview,
      this._extensionUri,
      'Commit Details',
      this._state(session),
    );
  }

  private _state(session: CommitDetailsSession): CommitDetailsState {
    return {
      mode: 'commitDetails',
      root: session.repo.root,
      entry: session.entry,
      draft: session.draft,
      persisted: session.persisted,
      saving: session.saving,
      error: session.error,
      seq: ++session.seq,
    };
  }

  private _postState(session: CommitDetailsSession): void {
    if (session.disposed) {
      return;
    }
    void session.panel.webview.postMessage({ type: 'state', payload: this._state(session) });
  }

  private async _handleMessage(session: CommitDetailsSession, raw: unknown): Promise<void> {
    const parsed = CommitDetailsMessageSchema.safeParse(raw);
    if (!parsed.success) {
      getLogger().debug(`[details] invalid message for ${session.document.changeId}: ${parsed.error.message}`);
      return;
    }
    const message = parsed.data;
    switch (message.type) {
      case 'ready':
        this._postState(session);
        return;
      case 'draft': {
        const previousDraft = session.draft;
        session.draft = message.payload.description;
        const wasDirty = previousDraft !== session.persisted;
        const nowDirty = session.draft !== session.persisted;
        if (!wasDirty && nowDirty) {
          const nextDraft = session.draft;
          this._onDidChangeCustomDocument.fire({
            document: session.document,
            undo: () => this._applyDraft(session, previousDraft),
            redo: () => this._applyDraft(session, nextDraft),
            label: 'Edit commit description',
          });
        }
        return;
      }
      case 'save':
        session.draft = message.payload.description;
        await this._saveSession(session);
        return;
      case 'revert':
        this._revertSession(session);
        return;
      case 'openFile':
        await this._openFile(session, message.payload.path, message.payload.status);
        return;
    }
  }

  private _applyDraft(session: CommitDetailsSession, draft: string): void {
    if (session.disposed) {
      return;
    }
    session.draft = draft;
    this._postState(session);
  }

  private _revertSession(session: CommitDetailsSession): void {
    if (session.disposed) {
      return;
    }
    session.draft = session.persisted;
    session.error = undefined;
    this._postState(session);
  }

  private _scheduleRefresh(session: CommitDetailsSession): void {
    if (session.disposed) {
      return;
    }
    if (session.refreshTimer) {
      clearTimeout(session.refreshTimer);
    }
    session.refreshTimer = setTimeout(() => {
      session.refreshTimer = undefined;
      void this._refreshSession(session);
    }, REFRESH_DEBOUNCE_MS);
  }

  private async _refreshSession(session: CommitDetailsSession): Promise<void> {
    if (session.disposed || session.saving) {
      return;
    }
    try {
      const entries = await session.repo.client.getLog(session.document.changeId, 1, true);
      const entry = entries[0];
      if (session.disposed || !entry) {
        return;
      }
      const nextPersisted = entry.description.trim();
      session.draft = resolveCommitDetailsDraft(session.draft, session.persisted, nextPersisted);
      session.persisted = nextPersisted;
      session.entry = entry;
      this._postState(session);
    } catch (err: unknown) {
      getLogger().debug(`[details] refresh failed for ${session.document.changeId}: ${String(err)}`);
    }
  }

  private async _saveSession(session: CommitDetailsSession): Promise<boolean> {
    if (session.disposed || session.saving) {
      return false;
    }
    if (session.entry.is_immutable) {
      session.error = 'Immutable commit cannot be modified.';
      this._postState(session);
      return false;
    }
    session.saving = true;
    session.error = undefined;
    this._postState(session);
    try {
      await session.repo.client.describeRevision(session.document.changeId, session.draft);
      const entries = await session.repo.client.getLog(session.document.changeId, 1, true);
      const entry = entries[0];
      if (!entry) {
        throw new Error('Commit not found after save');
      }
      session.entry = entry;
      session.persisted = entry.description.trim();
      session.draft = session.persisted;
      session.saving = false;
      this._postState(session);
      return true;
    } catch (err: unknown) {
      session.saving = false;
      session.error = err instanceof Error ? err.message : String(err);
      getLogger().warn(`[details] save failed for ${session.document.changeId}: ${String(err)}`);
      this._postState(session);
      return false;
    }
  }

  private async _openFile(session: CommitDetailsSession, filePath: string, status?: string): Promise<void> {
    const root = session.repo.root;
    const isWorkingCopy = session.entry.is_current_working_copy === true;
    const revision = isWorkingCopy ? '@' : session.document.changeId;
    const contentUri = (rev: string) =>
      vscode.Uri.from({
        scheme: 'jvl-view',
        path: `/${filePath.replace(/\\/g, '/')}`,
        query: new URLSearchParams({ root, rev }).toString(),
      });
    const left = contentUri(isWorkingCopy ? '@-' : `parents(${revision})`);
    const right = isWorkingCopy
      ? status === 'deleted'
        ? contentUri('empty')
        : vscode.Uri.file(path.join(root, filePath))
      : contentUri(revision);
    const title = `${filePath} (${isWorkingCopy ? 'Working Copy' : revision})`;
    await vscode.commands.executeCommand('vscode.diff', left, right, title);
  }

  async saveCustomDocument(document: JvlCommitDocument, _cancellation: vscode.CancellationToken): Promise<void> {
    const session = this._sessions.get(document.uri.toString());
    if (!session) {
      return;
    }
    const ok = await this._saveSession(session);
    if (!ok && session.error) {
      throw new Error(session.error);
    }
  }

  async saveCustomDocumentAs(
    document: JvlCommitDocument,
    _destination: vscode.Uri,
    cancellation: vscode.CancellationToken,
  ): Promise<void> {
    await this.saveCustomDocument(document, cancellation);
  }

  async revertCustomDocument(document: JvlCommitDocument, _cancellation: vscode.CancellationToken): Promise<void> {
    const session = this._sessions.get(document.uri.toString());
    if (session) {
      this._revertSession(session);
    }
  }

  backupCustomDocument(
    document: JvlCommitDocument,
    _context: vscode.CustomDocumentBackupContext,
    _cancellation: vscode.CancellationToken,
  ): Thenable<vscode.CustomDocumentBackup> {
    return Promise.resolve({
      id: `${document.uri.toString()}#${Date.now()}`,
      delete: () => {},
    });
  }

  private _disposeSession(session: CommitDetailsSession): void {
    if (session.disposed) {
      return;
    }
    session.disposed = true;
    if (session.refreshTimer) {
      clearTimeout(session.refreshTimer);
      session.refreshTimer = undefined;
    }
    for (const disposable of session.disposables) {
      disposable.dispose();
    }
    session.disposables.length = 0;
    this._sessions.delete(session.document.uri.toString());
  }

  dispose(): void {
    for (const session of this._sessions.values()) {
      this._disposeSession(session);
    }
    this._onDidChangeCustomDocument.dispose();
  }
}

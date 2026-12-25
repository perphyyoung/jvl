import path from 'node:path';
import * as vscode from 'vscode';
import { LINE_HISTORY_MAX_ENTRIES, normalizeLineHistoryPayload } from '../shared/line-history';
import { loadLineHistory, resolveGitDir } from './line-history-git';
import { LineHistoryPanel } from './line-history-panel';
import { getLogger } from './logger';
import type { OperationFeedback } from './operation-feedback';
import type { RepositoryManager } from './repository-manager';

export class LineHistoryService implements vscode.Disposable {
  private readonly _panel: LineHistoryPanel;

  constructor(
    private readonly _manager: RepositoryManager,
    extensionUri: vscode.Uri,
    private readonly _feedback: OperationFeedback,
  ) {
    this._panel = new LineHistoryPanel(extensionUri);
  }

  dispose(): void {
    this._panel.dispose();
  }

  async open(arg?: unknown): Promise<void> {
    const editor = vscode.window.activeTextEditor;
    const fallbackLine = editor?.selection.active.line;
    const payload = normalizeLineHistoryPayload(arg, {
      fileName: editor?.document.fileName,
      lineNumber: fallbackLine,
    });
    if (!payload) {
      await vscode.window.showInformationMessage(
        'Open Line History from a line-blame hover or the editor context menu.',
      );
      return;
    }

    let absolutePath = payload.fileName;
    if (!absolutePath && payload.path) {
      if (path.isAbsolute(payload.path)) {
        absolutePath = payload.path;
      } else if (payload.root) {
        absolutePath = path.join(payload.root, payload.path);
      }
    }
    let repo = payload.root ? this._manager.getRepo(payload.root) : undefined;
    if (!repo && absolutePath) {
      repo = this._manager.getRepoForFile(absolutePath);
    }
    if (!repo) {
      await vscode.window.showInformationMessage('Open Line History from a file inside a tracked repository.');
      return;
    }
    if (!absolutePath) {
      if (!payload.path) {
        await vscode.window.showInformationMessage(
          'Open Line History from a line-blame hover or the editor context menu.',
        );
        return;
      }
      absolutePath = path.join(repo.root, payload.path);
    }

    const line = payload.line ?? (payload.lineNumber !== undefined ? payload.lineNumber + 1 : undefined);
    if (!line || line < 1) {
      await vscode.window.showInformationMessage(
        'Line History needs a cursor line; place the cursor on a line and try again.',
      );
      return;
    }
    const relativePath = path.relative(repo.root, absolutePath).replace(/\\/g, '/');
    if (!relativePath || relativePath.startsWith('..') || path.isAbsolute(relativePath)) {
      return;
    }
    const gitDir = await resolveGitDir(repo.root);
    if (!gitDir) {
      await vscode.window.showInformationMessage('Line history requires a git-backed repository.');
      return;
    }

    await this._feedback.run({ title: 'Loading line history...' }, async () => {
      const parentEntries = await repo.client.getLog('@-', 1, false);
      const startSha = parentEntries[0]?.commit_id;
      if (!startSha) {
        await vscode.window.showInformationMessage('No committed history for this line.');
        return;
      }
      const entries = await loadLineHistory({
        root: repo.root,
        gitDir,
        relativePath,
        line,
        startSha,
        limit: LINE_HISTORY_MAX_ENTRIES,
      });
      if (entries.length === 0) {
        await vscode.window.showInformationMessage('No committed history for this line.');
        return;
      }
      getLogger().debug(`[history] opened ${relativePath}:${line} entries=${entries.length}`);
      this._panel.open(repo.root, relativePath, line, entries);
    });
  }
}

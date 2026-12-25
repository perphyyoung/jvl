import path from 'node:path';
import * as vscode from 'vscode';
import { LineHistoryMessageSchema } from '../shared/schemas';
import { shortSha, type LineHistoryEntry } from '../shared/line-history';
import type { LineHistoryState } from '../shared/types';
import { getLogger } from './logger';
import { createRevisionContentUri } from './revision-uri';
import { getWebviewHtml } from './webview-html';

const PANEL_VIEW_TYPE = 'jvl.lineHistoryPanel';
const PANEL_TITLE_PREFIX = 'Line History:';
const PANEL_WEBVIEW_TITLE = 'Line History';

export class LineHistoryPanel implements vscode.Disposable {
  private _panel: vscode.WebviewPanel | undefined;
  private _state: LineHistoryState | undefined;
  private _seq = 0;
  private _disposables: vscode.Disposable[] = [];

  constructor(private readonly _extensionUri: vscode.Uri) {}

  open(root: string, relativePath: string, line: number, entries: LineHistoryEntry[]): void {
    const state: LineHistoryState = {
      mode: 'lineHistory',
      root,
      path: relativePath,
      line,
      entries,
      seq: ++this._seq,
    };
    this._state = state;
    const title = `${PANEL_TITLE_PREFIX} ${path.basename(relativePath)}:${line}`;
    if (this._panel) {
      this._panel.title = title;
      this._panel.reveal(undefined, true);
      void this._panel.webview.postMessage({ type: 'state', payload: state });
      return;
    }

    const panel = vscode.window.createWebviewPanel(PANEL_VIEW_TYPE, title, vscode.ViewColumn.Active, {
      enableScripts: true,
      retainContextWhenHidden: true,
      localResourceRoots: [this._extensionUri],
    });
    this._panel = panel;
    this._disposables.push(
      panel.webview.onDidReceiveMessage((raw: unknown) => {
        void this._handleMessage(raw);
      }),
      panel.onDidDispose(() => {
        if (this._panel === panel) {
          this._panel = undefined;
        }
        this._state = undefined;
        this._clearDisposables();
      }),
    );
    void this._loadHtml(panel, state);
  }

  dispose(): void {
    const panel = this._panel;
    this._panel = undefined;
    this._state = undefined;
    this._clearDisposables();
    panel?.dispose();
  }

  private async _loadHtml(panel: vscode.WebviewPanel, state: LineHistoryState): Promise<void> {
    try {
      const html = await getWebviewHtml(panel.webview, this._extensionUri, PANEL_WEBVIEW_TITLE, state);
      if (this._panel === panel) {
        panel.webview.html = html;
      }
    } catch (err: unknown) {
      getLogger().warn(`[history] load html failed: ${String(err)}`);
    }
  }

  private async _handleMessage(raw: unknown): Promise<void> {
    const parsed = LineHistoryMessageSchema.safeParse(raw);
    if (!parsed.success) {
      getLogger().warn(`[history] invalid message: ${JSON.stringify(raw)}`);
      return;
    }
    const message = parsed.data;
    if (message.type === 'ready') {
      if (this._state && this._panel) {
        void this._panel.webview.postMessage({ type: 'state', payload: this._state });
      }
      return;
    }
    await this._openEntry(message.payload.sha);
  }

  private async _openEntry(sha: string): Promise<void> {
    const state = this._state;
    if (!state) {
      return;
    }
    const left = createRevisionContentUri(state.root, `parents(${sha})`, state.path);
    const right = createRevisionContentUri(state.root, sha, state.path);
    const title = `${path.basename(state.path)} @ ${shortSha(sha)}`;
    await vscode.commands.executeCommand('vscode.diff', left, right, title, {
      preview: true,
      preserveFocus: true,
    });
  }

  private _clearDisposables(): void {
    for (const disposable of this._disposables) {
      disposable.dispose();
    }
    this._disposables.length = 0;
  }
}

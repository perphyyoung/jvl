import * as vscode from 'vscode';
import { getLogger } from './logger';

export const OPERATION_FEEDBACK_DELAY_MS = 250;
export const SHOW_LOG_ACTION = 'Show Log';

const STATUS_BAR_PRIORITY = 100;

export type OperationProgress = 'status' | 'notification' | 'source-control' | 'none';

export interface OperationOptions {
  title: string;
  progress?: OperationProgress;
  notifySuccess?: string;
  onError?: (err: unknown) => void | Promise<void>;
  logFailure?: boolean;
}

interface ActiveOperation {
  title: string;
  visible: boolean;
}

export class OperationFeedback implements vscode.Disposable {
  private readonly _statusBar: vscode.StatusBarItem;
  private readonly _active = new Map<number, ActiveOperation>();
  private _seq = 0;

  constructor(private readonly _openLog?: () => void | Promise<void>) {
    this._statusBar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, STATUS_BAR_PRIORITY);
    this._statusBar.name = 'JVL';
  }

  async run<T>(options: OperationOptions, task: () => Promise<T>): Promise<T | undefined> {
    const progress = options.progress ?? 'status';
    const id = ++this._seq;
    let statusTimer: ReturnType<typeof setTimeout> | undefined;
    if (progress === 'status') {
      const active: ActiveOperation = { title: options.title, visible: false };
      this._active.set(id, active);
      statusTimer = setTimeout(() => {
        if (!this._active.has(id)) {
          return;
        }
        active.visible = true;
        this._renderStatusBar();
      }, OPERATION_FEEDBACK_DELAY_MS);
    }

    let progressDone: (() => void) | undefined;
    let finished = false;
    let progressTimer: ReturnType<typeof setTimeout> | undefined;
    if (progress === 'notification' || progress === 'source-control') {
      const location =
        progress === 'notification' ? vscode.ProgressLocation.Notification : vscode.ProgressLocation.SourceControl;
      progressTimer = setTimeout(() => {
        if (finished) {
          return;
        }
        void vscode.window
          .withProgress({ location, title: options.title, cancellable: false }, () => {
            return new Promise<void>((resolve) => {
              progressDone = resolve;
              if (finished) {
                resolve();
              }
            });
          })
          .then(undefined, () => undefined);
      }, OPERATION_FEEDBACK_DELAY_MS);
    }

    try {
      const result = await task();
      if (options.notifySuccess) {
        void vscode.window.showInformationMessage(options.notifySuccess);
      }
      return result;
    } catch (err: unknown) {
      if (options.logFailure !== false) {
        getLogger().warn(`[op] ${options.title} failed: ${String(err)}`);
      }
      if (options.onError) {
        await options.onError(err);
      } else {
        await this.reportError(err);
      }
      return undefined;
    } finally {
      finished = true;
      if (statusTimer) {
        clearTimeout(statusTimer);
      }
      if (progressTimer) {
        clearTimeout(progressTimer);
      }
      if (progress === 'status') {
        this._active.delete(id);
        this._renderStatusBar();
      }
      progressDone?.();
    }
  }

  async reportError(err: unknown): Promise<void> {
    const message = `JVL: ${String(err)}`;
    if (!this._openLog) {
      await vscode.window.showErrorMessage(message);
      return;
    }
    const selection = await vscode.window.showErrorMessage(message, SHOW_LOG_ACTION);
    if (selection === SHOW_LOG_ACTION) {
      try {
        await this._openLog();
      } catch (openErr: unknown) {
        getLogger().warn(`[op] open log failed: ${String(openErr)}`);
      }
    }
  }

  private _renderStatusBar(): void {
    const visible = [...this._active.values()].filter((entry) => entry.visible);
    if (visible.length === 0) {
      this._statusBar.hide();
      return;
    }
    const latest = visible[visible.length - 1];
    const suffix = visible.length > 1 ? ` (+${visible.length - 1})` : '';
    this._statusBar.text = `$(sync~spin) JVL: ${latest.title}${suffix}`;
    this._statusBar.tooltip = 'JVL operation in progress';
    this._statusBar.show();
  }

  dispose(): void {
    this._active.clear();
    this._statusBar.hide();
    this._statusBar.dispose();
  }
}

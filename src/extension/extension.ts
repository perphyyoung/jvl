import path from 'node:path';
import * as vscode from 'vscode';
import { CommitDetailsEditorProvider, COMMIT_DETAILS_VIEW_TYPE, openCommitDetails } from './commit-details';
import { JjClient } from './jj';
import { getLogger, initLogger, LOG_FILE_NAME, type JvlLogger } from './logger';
import { RepositoryManager } from './repository-manager';
import { completeSquashMessage, findActiveSquashMessagePath, isSquashMessageFile } from './squash-message';
import { JvlWebviewProvider } from './view-provider';

const CHANGES_VIEW_MODE_STORAGE_KEY = 'jvl.changesViewMode';

function resolveLogPath(context: vscode.ExtensionContext): string {
  return path.join(context.extensionUri.fsPath, LOG_FILE_NAME);
}

class JvlViewContentProvider implements vscode.TextDocumentContentProvider {
  constructor(private readonly _manager: RepositoryManager) {}

  async provideTextDocumentContent(uri: vscode.Uri): Promise<string> {
    const params = new URLSearchParams(uri.query);
    const root = params.get('root');
    const revision = params.get('rev');
    if (!root || !revision) {
      return '';
    }
    if (revision === 'empty') {
      return '';
    }
    const filePath = uri.path.replace(/^\/+/, '');
    const repo = this._manager.getRepo(root);
    const client = repo?.client ?? new JjClient(root);
    try {
      return await client.getFileContent(revision, filePath);
    } catch (err: unknown) {
      getLogger().warn(`[jj] read file failed ${filePath}@${revision}: ${String(err)}`);
      return '';
    }
  }
}

export interface JvlApi {
  manager: RepositoryManager;
}

export async function activate(context: vscode.ExtensionContext): Promise<JvlApi> {
  const isE2E = process.env.JVL_E2E === '1';
  const isDev = context.extensionMode === vscode.ExtensionMode.Development;
  let logger: JvlLogger;
  if (isE2E || isDev) {
    const logPath = resolveLogPath(context);
    logger = initLogger({
      filePath: logPath,
      fileLevel: isE2E ? 'debug' : 'info',
      consoleLevel: isE2E ? null : 'warn',
    });
    logger.info(`[start] jvl activate node=${process.version} log=${logPath} e2e=${isE2E}`);
  } else {
    const outputChannel = vscode.window.createOutputChannel('JVL', { log: true });
    context.subscriptions.push(outputChannel);
    logger = initLogger({
      output: outputChannel,
      consoleLevel: 'warn',
    });
    logger.info(`[start] jvl activate node=${process.version} output=JVL e2e=${isE2E}`);
  }
  const manager = new RepositoryManager(context, logger);
  context.subscriptions.push(manager);

  const contentProvider = new JvlViewContentProvider(manager);
  context.subscriptions.push(vscode.workspace.registerTextDocumentContentProvider('jvl-view', contentProvider));

  const reposProvider = new JvlWebviewProvider(manager, context.extensionUri, 'repos');
  const changesProvider = new JvlWebviewProvider(manager, context.extensionUri, 'changes');
  const logProvider = new JvlWebviewProvider(manager, context.extensionUri, 'log');
  const commitDetailsProvider = new CommitDetailsEditorProvider(manager, context.extensionUri);
  context.subscriptions.push(
    reposProvider,
    changesProvider,
    logProvider,
    commitDetailsProvider,
    vscode.window.registerWebviewViewProvider('jvl.reposView', reposProvider, {
      webviewOptions: { retainContextWhenHidden: true },
    }),
    vscode.window.registerWebviewViewProvider('jvl.changesView', changesProvider, {
      webviewOptions: { retainContextWhenHidden: true },
    }),
    vscode.window.registerWebviewViewProvider('jvl.logView', logProvider, {
      webviewOptions: { retainContextWhenHidden: true },
    }),
    vscode.window.registerCustomEditorProvider(COMMIT_DETAILS_VIEW_TYPE, commitDetailsProvider, {
      webviewOptions: { retainContextWhenHidden: true },
    }),
  );

  const storedViewMode = context.workspaceState.get<'list' | 'tree'>(CHANGES_VIEW_MODE_STORAGE_KEY);
  await changesProvider.setViewMode(storedViewMode === 'tree' ? 'tree' : 'list');

  let undoRedoBusy = false;
  const runUndoRedo = async (action: 'undo' | 'redo'): Promise<void> => {
    if (undoRedoBusy) {
      return;
    }
    const repo = manager.focusedRepo;
    if (!repo) {
      return;
    }
    undoRedoBusy = true;
    try {
      await vscode.window.withProgress(
        { location: vscode.ProgressLocation.Window, title: action === 'undo' ? 'Undoing...' : 'Redoing...' },
        () => (action === 'undo' ? repo.client.undo() : repo.client.redo()),
      );
      await manager.refreshFocused(true);
    } catch (err: unknown) {
      getLogger().warn(`[jj] ${action} failed for ${repo.root}: ${String(err)}`);
      void vscode.window.showErrorMessage(`JVL: ${String(err)}`);
    } finally {
      undoRedoBusy = false;
    }
  };

  context.subscriptions.push(
    vscode.commands.registerCommand('jvl.refreshAll', async () => {
      await manager.scan();
    }),
    vscode.commands.registerCommand('jvl.reposSort', async (arg?: unknown) => {
      await reposProvider.pickSort(arg);
    }),
    vscode.commands.registerCommand('jvl.refreshChanges', async () => {
      await manager.refreshFocused(true);
    }),
    vscode.commands.registerCommand('jvl.undo', () => runUndoRedo('undo')),
    vscode.commands.registerCommand('jvl.redo', () => runUndoRedo('redo')),
    vscode.commands.registerCommand('jvl.commit', async () => {
      await changesProvider.commitFocused();
    }),
    vscode.commands.registerCommand('jvl.new', async () => {
      await changesProvider.newChange();
    }),
    vscode.commands.registerCommand('jvl.changesAsTree', async () => {
      await changesProvider.setViewMode('tree');
      await context.workspaceState.update(CHANGES_VIEW_MODE_STORAGE_KEY, 'tree');
    }),
    vscode.commands.registerCommand('jvl.changesAsList', async () => {
      await changesProvider.setViewMode('list');
      await context.workspaceState.update(CHANGES_VIEW_MODE_STORAGE_KEY, 'list');
    }),
    vscode.commands.registerCommand('jvl.untrackRepository', async (arg?: unknown) => {
      const root =
        typeof arg === 'string' ? arg : ((arg as { root?: string } | undefined)?.root ?? manager.focusedRoot);
      if (root) {
        await manager.untrackRepository(root);
      }
    }),
    vscode.commands.registerCommand('jvl.openCommitDetails', async (arg?: unknown) => {
      const payload = (arg && typeof arg === 'object' ? arg : {}) as { root?: string; changeId?: string };
      const root = payload.root ?? manager.focusedRoot;
      if (!root) {
        return;
      }
      const changeId = payload.changeId ?? manager.focusedRepo?.snapshot?.currentEntry?.change_id ?? '@';
      await openCommitDetails(root, changeId);
    }),
    vscode.commands.registerCommand('jvl.completeSquashRevision', async () => {
      const messagePath = findActiveSquashMessagePath();
      if (!messagePath) {
        return;
      }
      await completeSquashMessage(messagePath, manager);
    }),
    vscode.window.tabGroups.onDidChangeTabs((event) => {
      for (const tab of event.closed) {
        if (tab.input instanceof vscode.TabInputText && isSquashMessageFile(tab.input.uri.fsPath)) {
          void completeSquashMessage(tab.input.uri.fsPath, manager);
        }
      }
    }),
    vscode.workspace.onDidChangeConfiguration(async (event) => {
      if (
        event.affectsConfiguration('jvl.detectSubRepositories') ||
        event.affectsConfiguration('jvl.scanRepositories') ||
        event.affectsConfiguration('jvl.ignoredRepositories') ||
        event.affectsConfiguration('jvl.binaryPath')
      ) {
        await manager.scan();
      } else if (
        event.affectsConfiguration('jvl.changesDepth') ||
        event.affectsConfiguration('jvl.logLimit') ||
        event.affectsConfiguration('jvl.remoteLogDepth')
      ) {
        await manager.refreshFocused(true);
      }
    }),
    vscode.workspace.onDidChangeWorkspaceFolders(async () => {
      await manager.scan();
    }),
  );

  void manager.scan();
  return { manager };
}

export function deactivate(): void {
  getLogger().info('[quit] jvl deactivate');
}

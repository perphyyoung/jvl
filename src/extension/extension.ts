import path from 'node:path';
import * as vscode from 'vscode';
import { CommitDetailsEditorProvider, COMMIT_DETAILS_VIEW_TYPE, openCommitDetails } from './commit-details';
import { JjClient } from './jj';
import { LineBlameProvider } from './line-blame-provider';
import { LineHistoryService } from './line-history';
import { getLogger, initLogger, LOG_FILE_NAME, type JvlLogger } from './logger';
import { OperationFeedback } from './operation-feedback';
import { RepositoryManager } from './repository-manager';
import { completeSquashMessage, findActiveSquashMessagePath, isSquashMessageFile } from './squash-message';
import { JvlWebviewProvider } from './view-provider';

const CHANGES_VIEW_MODE_STORAGE_KEY = 'jvl.changesViewMode';
const OPEN_DIFF_ON_CLICK_SETTING = 'jvl.openDiffOnClick';
const OPEN_DIFF_ON_CLICK_CONTEXT = 'jvl.openDiffOnClick';

function openDiffOnClickEnabled(): boolean {
  return vscode.workspace.getConfiguration('jvl').get<boolean>('openDiffOnClick', true);
}

async function syncOpenDiffOnClickContext(): Promise<void> {
  await vscode.commands.executeCommand('setContext', OPEN_DIFF_ON_CLICK_CONTEXT, openDiffOnClickEnabled());
}

async function toggleOpenDiffOnClick(): Promise<void> {
  const config = vscode.workspace.getConfiguration('jvl');
  const info = config.inspect<boolean>('openDiffOnClick');
  const target =
    info?.workspaceFolderValue !== undefined
      ? vscode.ConfigurationTarget.WorkspaceFolder
      : info?.workspaceValue !== undefined
        ? vscode.ConfigurationTarget.Workspace
        : vscode.ConfigurationTarget.Global;
  await config.update('openDiffOnClick', !openDiffOnClickEnabled(), target);
}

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
  let openLog: () => void | Promise<void>;
  if (isE2E || isDev) {
    const logPath = resolveLogPath(context);
    logger = initLogger({
      filePath: logPath,
      fileLevel: isE2E ? 'debug' : 'info',
      consoleLevel: isE2E ? null : 'warn',
    });
    openLog = async () => {
      await vscode.window.showTextDocument(vscode.Uri.file(logPath), { preview: true });
    };
    logger.info(`[start] jvl activate node=${process.version} log=${logPath} e2e=${isE2E}`);
  } else {
    const outputChannel = vscode.window.createOutputChannel('JVL', { log: true });
    context.subscriptions.push(outputChannel);
    openLog = () => {
      outputChannel.show();
    };
    logger = initLogger({
      output: outputChannel,
      consoleLevel: 'warn',
    });
    logger.info(`[start] jvl activate node=${process.version} output=JVL e2e=${isE2E}`);
  }
  const feedback = new OperationFeedback(openLog);
  context.subscriptions.push(feedback);
  const manager = new RepositoryManager(context, logger);
  context.subscriptions.push(manager);
  await syncOpenDiffOnClickContext();

  const contentProvider = new JvlViewContentProvider(manager);
  context.subscriptions.push(vscode.workspace.registerTextDocumentContentProvider('jvl-view', contentProvider));

  const reposProvider = new JvlWebviewProvider(manager, context.extensionUri, 'repos', feedback);
  const changesProvider = new JvlWebviewProvider(manager, context.extensionUri, 'changes', feedback);
  const logProvider = new JvlWebviewProvider(manager, context.extensionUri, 'log', feedback);
  const commitDetailsProvider = new CommitDetailsEditorProvider(manager, context.extensionUri);
  const lineBlameProvider = new LineBlameProvider(manager);
  const lineHistoryService = new LineHistoryService(manager, context.extensionUri, feedback);
  context.subscriptions.push(
    reposProvider,
    changesProvider,
    logProvider,
    commitDetailsProvider,
    lineBlameProvider,
    lineHistoryService,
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
      await feedback.run({ title: action === 'undo' ? 'Undoing...' : 'Redoing...' }, async () => {
        if (action === 'undo') {
          await repo.client.undo();
        } else {
          await repo.client.redo();
        }
        await manager.refreshFocused(true);
      });
    } finally {
      undoRedoBusy = false;
    }
  };

  context.subscriptions.push(
    vscode.commands.registerCommand('jvl.refreshAll', async () => {
      await feedback.run({ title: 'Refreshing repositories...' }, () => manager.scan());
    }),
    vscode.commands.registerCommand('jvl.reposSort', async (arg?: unknown) => {
      await reposProvider.pickSort(arg);
    }),
    vscode.commands.registerCommand('jvl.refreshChanges', async () => {
      await feedback.run({ title: 'Refreshing changes...' }, () => manager.refreshFocused(true));
    }),
    vscode.commands.registerCommand('jvl.undo', () => runUndoRedo('undo')),
    vscode.commands.registerCommand('jvl.redo', () => runUndoRedo('redo')),
    vscode.commands.registerCommand('jvl.commit', async () => {
      await changesProvider.commitFocused();
    }),
    vscode.commands.registerCommand('jvl.new', async () => {
      await changesProvider.newChange();
    }),
    vscode.commands.registerCommand('jvl.openDiffOnClickOn', toggleOpenDiffOnClick),
    vscode.commands.registerCommand('jvl.openDiffOnClickOff', toggleOpenDiffOnClick),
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
        await feedback.run({ title: 'Untracking repository...' }, () => manager.untrackRepository(root));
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
    vscode.commands.registerCommand('jvl.lineHistory', async (arg?: unknown) => {
      await lineHistoryService.open(arg);
    }),
    vscode.window.tabGroups.onDidChangeTabs((event) => {
      for (const tab of event.closed) {
        if (tab.input instanceof vscode.TabInputText && isSquashMessageFile(tab.input.uri.fsPath)) {
          void completeSquashMessage(tab.input.uri.fsPath, manager);
        }
      }
    }),
    vscode.workspace.onDidChangeConfiguration(async (event) => {
      if (event.affectsConfiguration(OPEN_DIFF_ON_CLICK_SETTING)) {
        await syncOpenDiffOnClickContext();
        changesProvider.refreshState();
      }
      if (
        event.affectsConfiguration('jvl.detectSubRepositories') ||
        event.affectsConfiguration('jvl.scanRepositories') ||
        event.affectsConfiguration('jvl.ignoredRepositories') ||
        event.affectsConfiguration('jvl.binaryPath')
      ) {
        await feedback.run({ title: 'Refreshing repositories...' }, () => manager.scan());
      } else if (
        event.affectsConfiguration('jvl.changesDepth') ||
        event.affectsConfiguration('jvl.logLimit') ||
        event.affectsConfiguration('jvl.remoteLogDepth')
      ) {
        await feedback.run({ title: 'Refreshing changes...' }, () => manager.refreshFocused(true));
      }
    }),
    vscode.workspace.onDidChangeWorkspaceFolders(async () => {
      await feedback.run({ title: 'Refreshing repositories...' }, () => manager.scan());
    }),
  );

  void feedback.run({ title: 'Scanning repositories...' }, () => manager.scan());
  return { manager };
}

export function deactivate(): void {
  getLogger().info('[quit] jvl deactivate');
}

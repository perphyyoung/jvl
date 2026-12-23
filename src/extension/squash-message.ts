import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as vscode from 'vscode';
import { JjClient } from './jj';
import { getLogger } from './logger';
import type { RepositoryManager } from './repository-manager';

const SQUASH_DIR_NAME = 'jvl-squash';
const SQUASH_MSG_NAME = 'SQUASH_MSG';
const SQUASH_META_NAME = 'SQUASH_META.json';
const SQUASH_COMMENT_PREFIX = 'JJ:';

interface SquashMeta {
  root: string;
  revision: string;
  into: string;
}

const completing = new Set<string>();

export function getSquashStorageDir(root: string): string {
  const hash = createHash('sha1').update(path.normalize(root).toLowerCase()).digest('hex');
  return path.join(os.tmpdir(), SQUASH_DIR_NAME, hash);
}

export function isSquashMessageFile(filePath: string): boolean {
  return path.basename(filePath) === SQUASH_MSG_NAME;
}

export function findActiveSquashMessagePath(): string | undefined {
  for (const editor of vscode.window.visibleTextEditors) {
    if (isSquashMessageFile(editor.document.uri.fsPath)) {
      return editor.document.uri.fsPath;
    }
  }
  for (const group of vscode.window.tabGroups.all) {
    for (const tab of group.tabs) {
      if (tab.input instanceof vscode.TabInputText && isSquashMessageFile(tab.input.uri.fsPath)) {
        return tab.input.uri.fsPath;
      }
    }
  }
  return undefined;
}

export async function beginSquashMessageEdit(options: {
  root: string;
  revision: string;
  into: string;
  sourceDescription: string;
  targetDescription: string;
}): Promise<void> {
  const storageDir = getSquashStorageDir(options.root);
  await fs.mkdir(storageDir, { recursive: true });
  const messagePath = path.join(storageDir, SQUASH_MSG_NAME);
  const metaPath = path.join(storageDir, SQUASH_META_NAME);
  const combined = `${options.targetDescription.trim()}\n\n${options.sourceDescription.trim()}`;
  const content = `${combined}\n\n${SQUASH_COMMENT_PREFIX} Please enter the commit message for your changes.\n${SQUASH_COMMENT_PREFIX} Lines starting with "${SQUASH_COMMENT_PREFIX}" will be ignored.\n${SQUASH_COMMENT_PREFIX} Save and close this tab to complete the squash.\n`;
  const meta: SquashMeta = { root: options.root, revision: options.revision, into: options.into };
  await fs.writeFile(messagePath, content, 'utf8');
  await fs.writeFile(metaPath, JSON.stringify(meta), 'utf8');
  const doc = await vscode.workspace.openTextDocument(messagePath);
  await vscode.window.showTextDocument(doc);
}

async function closeSquashTab(messagePath: string): Promise<void> {
  for (const group of vscode.window.tabGroups.all) {
    const tab = group.tabs.find(
      (item) => item.input instanceof vscode.TabInputText && item.input.uri.fsPath === messagePath,
    );
    if (tab) {
      await vscode.window.tabGroups.close(tab);
    }
  }
}

export async function completeSquashMessage(messagePath: string, manager: RepositoryManager): Promise<boolean> {
  const storageDir = path.dirname(messagePath);
  const metaPath = path.join(storageDir, SQUASH_META_NAME);
  if (completing.has(metaPath)) {
    return false;
  }
  completing.add(metaPath);
  try {
    let metaRaw: string;
    try {
      metaRaw = await fs.readFile(metaPath, 'utf8');
    } catch {
      return false;
    }
    const meta = JSON.parse(metaRaw) as Partial<SquashMeta>;
    if (!meta.root || !meta.revision || !meta.into) {
      throw new Error('Invalid squash metadata.');
    }
    const doc = vscode.workspace.textDocuments.find((item) => item.uri.fsPath === messagePath);
    if (doc?.isDirty) {
      await doc.save();
    }
    const raw = doc?.getText() ?? (await fs.readFile(messagePath, 'utf8'));
    const message = raw
      .split('\n')
      .filter((line) => !line.startsWith(SQUASH_COMMENT_PREFIX))
      .join('\n')
      .trim();
    if (message.length === 0) {
      void vscode.window.showWarningMessage('Squash message is empty. Aborting.');
      return false;
    }
    const repo = manager.getRepo(meta.root);
    const client = repo?.client ?? new JjClient(meta.root);
    await client.squashRevision({ revision: meta.revision, into: meta.into, message });
    await manager.refreshFocused(true);
    void vscode.window.showInformationMessage('Squash completed.');
    return true;
  } catch (err: unknown) {
    getLogger().warn(`[squash] complete failed: ${String(err)}`);
    void vscode.window.showErrorMessage(`JVL: ${err instanceof Error ? err.message : String(err)}`);
    return false;
  } finally {
    await fs.rm(metaPath, { force: true }).catch(() => undefined);
    await fs.rm(messagePath, { force: true }).catch(() => undefined);
    completing.delete(metaPath);
    await closeSquashTab(messagePath).catch(() => undefined);
  }
}

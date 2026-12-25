import * as vscode from 'vscode';

export function createRevisionContentUri(root: string, revision: string, filePath: string): vscode.Uri {
  return vscode.Uri.from({
    scheme: 'jvl-view',
    path: `/${filePath.replace(/\\/g, '/')}`,
    query: new URLSearchParams({ root, rev: revision }).toString(),
  });
}

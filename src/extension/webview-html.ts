import { promises as fs } from 'node:fs';
import * as vscode from 'vscode';
import { getLogger } from './logger';

function createNonce(): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  let text = '';
  for (let i = 0; i < 32; i++) {
    text += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return text;
}

function safeJsonStringify(data: unknown): string {
  return JSON.stringify(data).replace(/[<>/&\u2028\u2029]/g, (char) => {
    switch (char) {
      case '<':
        return '\\u003c';
      case '>':
        return '\\u003e';
      case '/':
        return '\\u002f';
      case '&':
        return '\\u0026';
      case '\u2028':
        return '\\u2028';
      case '\u2029':
        return '\\u2029';
      default:
        return char;
    }
  });
}

let cachedCodiconRules: string | undefined;

async function getCodiconRules(codiconCssPath: string): Promise<string> {
  if (cachedCodiconRules !== undefined) {
    return cachedCodiconRules;
  }
  try {
    const raw = await fs.readFile(codiconCssPath, 'utf8');
    cachedCodiconRules = raw.replace(/@font-face\s*\{[^}]*\}\s*/g, '').trim();
  } catch (err: unknown) {
    getLogger().warn(`[webview] read codicons failed ${codiconCssPath}: ${String(err)}`);
    cachedCodiconRules = '';
  }
  return cachedCodiconRules;
}

export async function getWebviewHtml(
  webview: vscode.Webview,
  extensionUri: vscode.Uri,
  title: string,
  initialData: unknown,
): Promise<string> {
  const scriptUri = webview.asWebviewUri(vscode.Uri.joinPath(extensionUri, 'dist', 'webview', 'webview.js'));
  const styleUri = webview.asWebviewUri(vscode.Uri.joinPath(extensionUri, 'dist', 'webview', 'webview.css'));
  const codiconTtfUri = webview.asWebviewUri(vscode.Uri.joinPath(extensionUri, 'media', 'codicons', 'codicon.ttf'));
  const jjIconsFontUri = webview.asWebviewUri(
    vscode.Uri.joinPath(extensionUri, 'media', 'custom-icons', 'jj-view-icons.woff2'),
  );
  const codiconCssPath = vscode.Uri.joinPath(extensionUri, 'media', 'codicons', 'codicon.css').fsPath;
  const codiconRules = await getCodiconRules(codiconCssPath);

  const nonce = createNonce();
  const initialState = `<script type="application/json" id="__INITIAL_STATE__" nonce="${nonce}">${safeJsonStringify(initialData)}</script>`;
  return `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource} 'unsafe-inline'; font-src ${webview.cspSource}; script-src 'nonce-${nonce}' ${webview.cspSource};">
    <link rel="stylesheet" href="${styleUri}">
    <style>
        html, body {
            margin: 0;
            padding: 0;
            height: 100%;
            background: var(--vscode-sideBar-background);
            color: var(--vscode-foreground);
            font-family: var(--vscode-font-family);
            font-size: var(--vscode-font-size);
        }
        @font-face {
            font-family: "codicon";
            font-display: block;
            src: url("${codiconTtfUri}") format("truetype");
        }
        @font-face {
            font-family: "jj-view-icons";
            font-display: block;
            src: url("${jjIconsFontUri}") format("woff2");
        }
        [class^="jj-icon-"], [class*=" jj-icon-"] {
            font-family: "jj-view-icons" !important;
            font-style: normal;
            -webkit-font-smoothing: antialiased;
            -moz-osx-font-smoothing: grayscale;
        }
        .jj-icon-squash-into::before { content: "\\f101"; }
        ${codiconRules}
    </style>
    <title>${title}</title>
</head>
<body>
    <div id="root"></div>
    ${initialState}
    <script nonce="${nonce}" src="${scriptUri}" defer></script>
</body>
</html>`;
}

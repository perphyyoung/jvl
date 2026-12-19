import { createRequire } from 'node:module';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';

const root = path.dirname(fileURLToPath(import.meta.url));
const production = process.argv.includes('--production');

async function copyCodicons() {
  const requireFromWebview = createRequire(path.join(root, 'packages/webview/package.json'));
  const cssPath = requireFromWebview.resolve('@vscode/codicons/dist/codicon.css');
  const ttfPath = requireFromWebview.resolve('@vscode/codicons/dist/codicon.ttf');
  const destDir = path.join(root, 'media/codicons');
  await fs.mkdir(destDir, { recursive: true });
  await fs.copyFile(cssPath, path.join(destDir, 'codicon.css'));
  await fs.copyFile(ttfPath, path.join(destDir, 'codicon.ttf'));
}

async function main() {
  await copyCodicons();
  await esbuild.build({
    entryPoints: [path.join(root, 'src/extension/extension.ts')],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node20',
    outfile: path.join(root, 'dist/extension.js'),
    external: ['vscode'],
    define: {
      // VS Code's Node 24 extension host throws on the legacy navigator getter;
      // zod's JIT probe only needs to know it is not in a Cloudflare worker.
      navigator: 'undefined',
    },
    sourcemap: !production,
    minify: production,
    logLevel: 'info',
  });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

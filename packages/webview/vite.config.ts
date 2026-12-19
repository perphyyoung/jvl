import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vue from '@vitejs/plugin-vue';
import { defineConfig } from 'vite';

const root = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  plugins: [
    vue({
      template: {
        compilerOptions: {
          isCustomElement: (tag) => tag.startsWith('vscode-'),
        },
      },
    }),
  ],
  resolve: {
    alias: {
      '@shared': path.resolve(root, '../../src/shared'),
    },
  },
  build: {
    outDir: path.resolve(root, '../../dist/webview'),
    emptyOutDir: true,
    cssCodeSplit: false,
    sourcemap: false,
    rollupOptions: {
      input: path.resolve(root, 'src/main.ts'),
      output: {
        format: 'iife',
        entryFileNames: 'webview.js',
        assetFileNames: 'webview.[ext]',
      },
    },
  },
});

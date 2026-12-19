import { describe, expect, it } from 'vitest';
import { buildFileTree, collectFilePaths, COMPACTED_FOLDER_SEPARATOR, flattenFileTree } from './file-tree';

describe('buildFileTree', () => {
  it('builds a sorted tree and compacts single-child folder chains', () => {
    const tree = buildFileTree([
      { path: 'src/core/state.ts', status: 'modified' },
      { path: 'README.md', status: 'modified' },
      { path: 'src/core/graph.ts', status: 'added' },
      { path: 'src/view/App.vue', status: 'added' },
    ]);

    expect(tree[0].type).toBe('folder');
    expect(tree[0].name).toBe('src');
    const src = tree[0];
    if (src.type !== 'folder') {
      throw new Error('expected folder');
    }
    const core = src.children.find((node) => node.type === 'folder' && node.name === 'core');
    expect(core?.type).toBe('folder');
    expect(collectFilePaths(src).sort()).toEqual(['src/core/graph.ts', 'src/core/state.ts', 'src/view/App.vue']);
    expect(tree[1].type).toBe('file');
    expect(tree[1].name).toBe('README.md');
  });

  it('compacts chain names', () => {
    const tree = buildFileTree([{ path: 'a/b/c/file.ts', status: 'modified' }]);
    expect(tree[0].name).toBe(`a${COMPACTED_FOLDER_SEPARATOR}b${COMPACTED_FOLDER_SEPARATOR}c`);
  });
});

describe('flattenFileTree', () => {
  it('hides children of collapsed folders', () => {
    const tree = buildFileTree([
      { path: 'src/core/state.ts', status: 'modified' },
      { path: 'src/view/App.vue', status: 'added' },
      { path: 'README.md', status: 'modified' },
    ]);
    const rows = flattenFileTree(tree, 0, (path) => path === 'src');
    expect(rows.map((row) => row.node.path)).toEqual(['src', 'README.md']);
  });

  it('keeps nested siblings when a child folder is collapsed', () => {
    const tree = buildFileTree([
      { path: 'src/core/state.ts', status: 'modified' },
      { path: 'src/core/graph.ts', status: 'modified' },
      { path: 'src/view/App.vue', status: 'added' },
    ]);
    const rows = flattenFileTree(tree, 0, (path) => path === 'src/core');
    expect(rows.map((row) => row.node.path)).toEqual(['src', 'src/core', 'src/view', 'src/view/App.vue']);
  });
});

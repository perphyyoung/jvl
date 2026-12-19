import type { JjFileChange } from './types';

export interface FileTreeFileNode {
  readonly type: 'file';
  readonly name: string;
  readonly path: string;
  readonly change: JjFileChange;
}

export interface FileTreeFolderNode {
  readonly type: 'folder';
  readonly name: string;
  readonly path: string;
  readonly children: FileTreeNode[];
}

export type FileTreeNode = FileTreeFolderNode | FileTreeFileNode;

export const COMPACTED_FOLDER_SEPARATOR = ' \\ ';

export interface FlatFileTreeNode {
  readonly node: FileTreeNode;
  readonly depth: number;
}

export function flattenFileTree(
  nodes: readonly FileTreeNode[],
  depth = 0,
  isCollapsed?: (path: string) => boolean,
): FlatFileTreeNode[] {
  const result: FlatFileTreeNode[] = [];
  for (const node of nodes) {
    result.push({ node, depth });
    if (node.type === 'folder' && !isCollapsed?.(node.path)) {
      result.push(...flattenFileTree(node.children, depth + 1, isCollapsed));
    }
  }
  return result;
}

export function collectFilePaths(node: FileTreeNode): string[] {
  if (node.type === 'file') {
    return [node.path];
  }
  return node.children.flatMap(collectFilePaths);
}

function sortChildren(children: FileTreeNode[]): void {
  children.sort((a, b) => {
    if (a.type !== b.type) {
      return a.type === 'folder' ? -1 : 1;
    }
    return a.name.localeCompare(b.name);
  });
  for (const child of children) {
    if (child.type === 'folder') {
      sortChildren(child.children);
    }
  }
}

function compactFolderChains(nodes: FileTreeNode[]): FileTreeNode[] {
  return nodes.map((node) => {
    if (node.type !== 'folder') {
      return node;
    }
    let name = node.name;
    let current: FileTreeFolderNode = node;
    while (current.children.length === 1 && current.children[0].type === 'folder') {
      const onlyChild = current.children[0];
      name = `${name}${COMPACTED_FOLDER_SEPARATOR}${onlyChild.name}`;
      current = onlyChild;
    }
    return {
      type: 'folder',
      name,
      path: current.path,
      children: compactFolderChains(current.children),
    };
  });
}

export function buildFileTree(changes: readonly JjFileChange[]): FileTreeNode[] {
  const root: FileTreeFolderNode = { type: 'folder', name: '', path: '', children: [] };

  for (const change of changes) {
    const segments = change.path.split(/[/\\]/).filter(Boolean);
    if (segments.length === 0) {
      continue;
    }
    let current = root;
    for (let index = 0; index < segments.length - 1; index++) {
      const name = segments[index];
      const folderPath = segments.slice(0, index + 1).join('/');
      let folder = current.children.find(
        (node): node is FileTreeFolderNode => node.type === 'folder' && node.name === name,
      );
      if (!folder) {
        folder = { type: 'folder', name, path: folderPath, children: [] };
        current.children.push(folder);
      }
      current = folder;
    }
    current.children.push({
      type: 'file',
      name: segments[segments.length - 1],
      path: change.path,
      change,
    });
  }

  sortChildren(root.children);
  return compactFolderChains(root.children);
}

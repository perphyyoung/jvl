<script setup lang="ts">
import { computed, nextTick, onMounted, reactive, ref, watch } from 'vue';
import { buildFileTree, collectFilePaths, flattenFileTree } from '@shared/file-tree';
import type { ChangesGroup, JjFileChange, JvlWebviewState } from '@shared/types';
import { post } from '../bridge';
import ContextMenu, { type ContextMenuItem } from './ContextMenu.vue';
import FileIcon from './FileIcon.vue';

const MAX_COMMIT_INPUT_HEIGHT = 240;
const COMMIT_INPUT_HEIGHT_BUFFER = 2;
const TREE_BASE_PADDING = 8;
const TREE_INDENT_PER_DEPTH = 10;
const TREE_FILE_ICON_OFFSET = 20;
const LIST_FILE_PADDING = 20;

interface DisplayGroup extends ChangesGroup {
  id: string;
  defaultExpanded: boolean;
}

interface StatusBadge {
  letter: string;
  title: string;
  className: string;
}

interface DisplayRow {
  type: 'file' | 'folder';
  name: string;
  path: string;
  depth: number;
  change?: JjFileChange;
  paths: string[];
  folder?: string;
  dirName?: string;
  badge?: StatusBadge;
}

const props = defineProps<{ state: JvlWebviewState }>();
const draft = ref(props.state.draft);
const textareaRef = ref<HTMLTextAreaElement | null>(null);
const expanded = reactive<Record<string, boolean>>({});
const collapsedFolders = reactive<Record<string, boolean>>({});
const menu = ref<{ x: number; y: number; group: DisplayGroup; row: DisplayRow } | undefined>(undefined);

function resizeInput(): void {
  const el = textareaRef.value;
  if (!el) {
    return;
  }
  el.style.height = 'auto';
  el.style.height = `${Math.min(el.scrollHeight + COMMIT_INPUT_HEIGHT_BUFFER, MAX_COMMIT_INPUT_HEIGHT)}px`;
}

onMounted(() => resizeInput());

watch(
  () => props.state.draft,
  (value) => {
    if (value !== draft.value) {
      draft.value = value;
      void nextTick(resizeInput);
    }
  },
);

function shortId(id: string | undefined): string {
  return id ? id.slice(0, 8) : '@';
}

const groups = computed<DisplayGroup[]>(() => {
  const snapshot = props.state.changes;
  if (!snapshot) {
    return [];
  }
  const result: DisplayGroup[] = [];
  if (snapshot.conflictedPaths.length > 0) {
    result.push({
      id: 'conflicts',
      changeId: '@',
      commitId: '',
      label: 'Merge Conflicts',
      description: '',
      isWorkingCopy: true,
      isMutable: true,
      changes: snapshot.workingCopyChanges.filter((change) => change.conflicted),
      defaultExpanded: true,
    });
  }
  const conflictSet = new Set(snapshot.conflictedPaths);
  result.push({
    id: 'working-copy',
    changeId: snapshot.currentEntry?.change_id ?? '@',
    commitId: snapshot.currentEntry?.commit_id ?? '',
    label: `Working Copy (${shortId(snapshot.currentEntry?.change_id)})`,
    description: snapshot.description,
    isWorkingCopy: true,
    isMutable: true,
    changes: snapshot.workingCopyChanges.filter((change) => !conflictSet.has(change.path)),
    defaultExpanded: true,
  });
  for (const ancestor of snapshot.ancestors) {
    result.push({
      id: `ancestor-${ancestor.changeId}`,
      changeId: ancestor.changeId,
      commitId: ancestor.commitId,
      label: ancestor.label,
      description: ancestor.description,
      isWorkingCopy: false,
      isMutable: ancestor.isMutable,
      isEmpty: ancestor.isEmpty,
      changes: ancestor.changes,
      defaultExpanded: ancestor.isEmpty === true,
    });
  }
  return result;
});

function isExpanded(group: DisplayGroup): boolean {
  return expanded[group.id] ?? group.defaultExpanded;
}

function toggleGroup(group: DisplayGroup): void {
  expanded[group.id] = !isExpanded(group);
}

function isFolderCollapsed(group: DisplayGroup, path: string): boolean {
  return collapsedFolders[`${group.id}:${path}`] === true;
}

function toggleFolder(group: DisplayGroup, path: string): void {
  const key = `${group.id}:${path}`;
  collapsedFolders[key] = !collapsedFolders[key];
}

function buildRows(group: DisplayGroup): DisplayRow[] {
  const changes = group.changes;
  if (props.state.viewMode === 'list') {
    return changes.map((change) => {
      const segments = change.path.split('/');
      return {
        type: 'file',
        name: segments[segments.length - 1] ?? change.path,
        dirName: segments.slice(0, -1).join('/'),
        path: change.path,
        depth: 0,
        change,
        paths: [change.path],
        badge: statusBadge(change),
      };
    });
  }
  const collapsed = (path: string) => isFolderCollapsed(group, path);
  return flattenFileTree(buildFileTree(changes), 0, collapsed).map(({ node, depth }) => {
    if (node.type === 'folder') {
      return {
        type: 'folder',
        name: node.name,
        path: node.path,
        depth,
        paths: collectFilePaths(node),
        folder: node.path,
      };
    }
    return {
      type: 'file',
      name: node.name,
      path: node.path,
      depth,
      change: node.change,
      paths: [node.path],
      badge: statusBadge(node.change),
    };
  });
}

function rowPaddingLeft(row: DisplayRow): number {
  if (row.type === 'folder') {
    return TREE_BASE_PADDING + row.depth * TREE_INDENT_PER_DEPTH;
  }
  if (props.state.viewMode === 'list') {
    return LIST_FILE_PADDING;
  }
  return TREE_BASE_PADDING + row.depth * TREE_INDENT_PER_DEPTH + TREE_FILE_ICON_OFFSET;
}

const displayGroups = computed(() =>
  groups.value.map((group) => ({
    ...group,
    open: isExpanded(group),
    rows: isExpanded(group) ? buildRows(group) : [],
  })),
);

function onInput(): void {
  resizeInput();
  post({ type: 'draft', payload: { description: draft.value } });
}

function openRow(group: DisplayGroup, row: DisplayRow): void {
  if (row.type === 'folder') {
    toggleFolder(group, row.path);
    return;
  }
  const snapshot = props.state.changes;
  if (!snapshot) {
    return;
  }
  post({
    type: 'openFile',
    payload: {
      root: snapshot.root,
      path: row.path,
      revision: group.isWorkingCopy ? '@' : group.changeId,
      isWorkingCopy: group.isWorkingCopy,
      status: row.change?.status,
    },
  });
}

function openMenu(event: MouseEvent, group: DisplayGroup, row: DisplayRow): void {
  menu.value = { x: event.clientX, y: event.clientY, group, row };
}

function onRowKeydown(event: KeyboardEvent, group: DisplayGroup, row: DisplayRow): void {
  if (row.type !== 'folder') {
    return;
  }
  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    toggleFolder(group, row.path);
  }
}

const menuItems = computed<ContextMenuItem[]>(() => {
  const current = menu.value;
  if (!current) {
    return [];
  }
  const items: ContextMenuItem[] = [];
  if (current.row.type === 'file') {
    items.push({ label: 'Open Changes', action: 'open' });
    if (current.group.isWorkingCopy || current.group.isMutable) {
      items.push({ label: 'Split File into New Commit Above', action: 'splitAbove' });
      items.push({ label: 'Split File into New Commit Below', action: 'splitBelow' });
    }
  }
  if (current.group.isWorkingCopy) {
    items.push({ label: 'Untrack', action: 'untrack', danger: true });
  }
  return items;
});

function onMenuSelect(action: string): void {
  const current = menu.value;
  menu.value = undefined;
  if (!current) {
    return;
  }
  const snapshot = props.state.changes;
  if (!snapshot) {
    return;
  }
  const revision = current.group.isWorkingCopy ? '@' : current.group.changeId;
  if (action === 'open') {
    openRow(current.group, current.row);
  } else if (action === 'splitAbove' || action === 'splitBelow') {
    post({
      type: 'splitFile',
      payload: {
        root: snapshot.root,
        path: current.row.path,
        revision,
        placement: action === 'splitAbove' ? 'above' : 'below',
      },
    });
  } else if (action === 'untrack') {
    post({
      type: 'untrack',
      payload: {
        root: snapshot.root,
        paths: current.row.paths,
        folder: current.row.folder,
      },
    });
  }
}

function statusBadge(change: JjFileChange | undefined): StatusBadge {
  if (change?.conflicted) {
    return { letter: '!', title: 'Conflicted', className: 'badge-conflicted' };
  }
  switch (change?.status) {
    case 'added':
      return { letter: 'A', title: 'Added', className: 'badge-added' };
    case 'deleted':
      return { letter: 'D', title: 'Deleted', className: 'badge-deleted' };
    case 'renamed':
      return { letter: 'R', title: 'Renamed', className: 'badge-renamed' };
    case 'copied':
      return { letter: 'C', title: 'Copied', className: 'badge-copied' };
    default:
      return { letter: 'M', title: 'Modified', className: 'badge-modified' };
  }
}
</script>

<template>
  <div class="changes-root" data-testid="jvl-changes-root">
    <div v-if="props.state.loading && !props.state.changes" class="empty-state">Loading…</div>
    <div v-else-if="!props.state.focusedRoot" class="empty-state">No repository selected.</div>
    <template v-else-if="props.state.changes">
      <div class="commit-box">
        <textarea
          ref="textareaRef"
          v-model="draft"
          class="commit-input"
          rows="1"
          placeholder="Describe your changes..."
          data-testid="jvl-commit-input"
          @input="onInput"
        ></textarea>
      </div>
      <div class="groups-list" role="tree">
        <div v-for="group in displayGroups" :key="group.id" class="changes-group">
          <div class="group-header" role="button" tabindex="0" @click="toggleGroup(group)">
            <i
              class="codicon"
              :class="group.open ? 'codicon-chevron-down' : 'codicon-chevron-right'"
              aria-hidden="true"
            ></i>
            <span class="group-label" :title="group.label">{{ group.label }}</span>
            <span class="count-badge">{{ group.changes.length }}</span>
          </div>
          <div v-if="group.open" class="group-rows">
            <div v-if="group.rows.length === 0" class="empty-group">No changes</div>
            <div
              v-for="row in group.rows"
              :key="`${group.id}:${row.path}`"
              class="change-row"
              :class="{ folder: row.type === 'folder', file: row.type === 'file' }"
              :style="{ paddingLeft: `${rowPaddingLeft(row)}px` }"
              :role="row.type === 'folder' ? 'button' : undefined"
              :tabindex="row.type === 'folder' ? 0 : undefined"
              @click="openRow(group, row)"
              @keydown="onRowKeydown($event, group, row)"
              @contextmenu.prevent="openMenu($event, group, row)"
            >
              <template v-if="row.type === 'folder'">
                <span class="row-icon">
                  <i
                    class="codicon"
                    :class="isFolderCollapsed(group, row.path) ? 'codicon-chevron-right' : 'codicon-chevron-down'"
                    aria-hidden="true"
                  ></i>
                </span>
                <span class="row-icon">
                  <i
                    class="codicon"
                    :class="isFolderCollapsed(group, row.path) ? 'codicon-folder' : 'codicon-folder-opened'"
                    aria-hidden="true"
                  ></i>
                </span>
                <span class="change-name" :title="row.path">{{ row.name }}</span>
              </template>
              <template v-else>
                <span class="change-label">
                  <FileIcon :filename="row.name" />
                  <span class="change-name" :class="{ deleted: row.change?.status === 'deleted' }" :title="row.path">
                    {{ row.name }}
                  </span>
                  <span v-if="row.dirName" class="dir-name">{{ row.dirName }}</span>
                </span>
                <span
                  v-if="row.badge"
                  class="status-badge"
                  :class="row.badge.className"
                  :title="row.badge.title"
                  :aria-label="row.badge.title"
                >
                  {{ row.badge.letter }}
                </span>
              </template>
            </div>
          </div>
        </div>
      </div>
    </template>
    <ContextMenu
      v-if="menu"
      :x="menu.x"
      :y="menu.y"
      :items="menuItems"
      @select="onMenuSelect"
      @close="menu = undefined"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, reactive, ref, watch } from 'vue';
import {
  getGroupActions,
  getHoverActions,
  getRowActions,
  toMenuEntries,
  type ChangeActionDef,
  type ChangeGroupKind,
  type ChangesActionId,
} from '@shared/change-actions';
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
  kind: ChangeGroupKind;
  revisionLabel: string;
  title: string;
  canAbsorb: boolean;
  canSquashIntoAncestor: boolean;
  actions: ChangeActionDef[];
  hoverActions: ChangeActionDef[];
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
  actions: ChangeActionDef[];
  hoverActions: ChangeActionDef[];
}

type MenuState =
  | { x: number; y: number; kind: 'row'; group: DisplayGroup; row: DisplayRow }
  | { x: number; y: number; kind: 'group'; group: DisplayGroup };

const props = defineProps<{ state: JvlWebviewState }>();
const draft = ref(props.state.draft);
const textareaRef = ref<HTMLTextAreaElement | null>(null);
const expanded = reactive<Record<string, boolean>>({});
const collapsedFolders = reactive<Record<string, boolean>>({});
const menu = ref<MenuState | undefined>(undefined);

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
  () => props.state,
  (state) => {
    menu.value = undefined;
    if (state.draft !== draft.value) {
      draft.value = state.draft;
      void nextTick(resizeInput);
    }
  },
);

function firstLine(text: string): string {
  return text.split('\n', 1)[0].trim();
}

const groups = computed<DisplayGroup[]>(() => {
  const snapshot = props.state.changes;
  if (!snapshot) {
    return [];
  }
  const result: Omit<DisplayGroup, 'actions' | 'hoverActions'>[] = [];
  if (snapshot.conflictedPaths.length > 0) {
    result.push({
      id: 'conflicts',
      kind: 'conflicts',
      changeId: '@',
      commitId: '',
      label: 'Merge Conflicts',
      revisionLabel: '@',
      title: 'Merge Conflicts',
      description: '',
      isWorkingCopy: true,
      isMutable: true,
      canAbsorb: false,
      canSquashIntoAncestor: false,
      defaultExpanded: true,
      changes: snapshot.workingCopyChanges.filter((change) => change.conflicted),
    } as Omit<DisplayGroup, 'actions' | 'hoverActions'>);
  }
  const conflictSet = new Set(snapshot.conflictedPaths);
  result.push({
    id: 'working-copy',
    kind: 'working-copy',
    changeId: snapshot.currentEntry?.change_id ?? '@',
    commitId: snapshot.currentEntry?.commit_id ?? '',
    label: 'Working Copy',
    revisionLabel: '@',
    title: 'Working Copy',
    description: snapshot.description,
    isWorkingCopy: true,
    isMutable: true,
    canSquash: snapshot.parentMutable && (snapshot.currentEntry?.parents.length ?? 0) === 1,
    canAbsorb: snapshot.currentEntry?.parents.some((parent) => parent.is_immutable !== true) ?? false,
    canSquashIntoAncestor: snapshot.ancestors.length > 1,
    defaultExpanded: true,
    changes: snapshot.workingCopyChanges.filter((change) => !conflictSet.has(change.path)),
  });
  snapshot.ancestors.forEach((ancestor, index) => {
    result.push({
      id: `ancestor-${ancestor.changeId}`,
      kind: 'ancestor',
      changeId: ancestor.changeId,
      commitId: ancestor.commitId,
      label: ancestor.label,
      revisionLabel: `@-${index + 1}`,
      title: firstLine(ancestor.description) || '(no description)',
      description: ancestor.description,
      isWorkingCopy: false,
      isMutable: ancestor.isMutable,
      isEmpty: ancestor.isEmpty,
      canSquash: ancestor.canSquash === true,
      canAbsorb: false,
      canSquashIntoAncestor: index < snapshot.ancestors.length - 1,
      defaultExpanded: ancestor.isEmpty === true,
      changes: ancestor.changes,
    });
  });
  return result.map((group) => {
    const actions = getGroupActions({
      groupKind: group.kind,
      canAbsorb: group.canAbsorb,
      canSquash: group.canSquash === true,
      isMutable: group.isMutable,
    });
    return { ...group, actions, hoverActions: getHoverActions(actions) };
  });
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

function rowActions(group: DisplayGroup, row: DisplayRow): ChangeActionDef[] {
  const snapshot = props.state.changes;
  return getRowActions({
    rowType: row.type,
    groupKind: group.kind,
    isMutable: group.isMutable,
    parentMutable: group.kind === 'working-copy' && snapshot?.parentMutable === true,
    canSquashAncestor: group.canSquash === true,
    canSquashIntoAncestor: group.canSquashIntoAncestor,
    hasChild: snapshot?.hasChild === true,
    openDiffOnClick: props.state.openDiffOnClick,
  });
}

function withActions(group: DisplayGroup, row: DisplayRow): DisplayRow {
  const actions = rowActions(group, row);
  return { ...row, actions, hoverActions: getHoverActions(actions) };
}

function buildRows(group: DisplayGroup): DisplayRow[] {
  const changes = group.changes;
  if (props.state.viewMode === 'list') {
    return changes.map((change) => {
      const segments = change.path.split('/');
      return withActions(group, {
        type: 'file',
        name: segments[segments.length - 1] ?? change.path,
        dirName: segments.slice(0, -1).join('/'),
        path: change.path,
        depth: 0,
        change,
        paths: [change.path],
        badge: statusBadge(change),
        actions: [],
        hoverActions: [],
      });
    });
  }
  const collapsed = (path: string) => isFolderCollapsed(group, path);
  return flattenFileTree(buildFileTree(changes), 1, collapsed).map(({ node, depth }) => {
    if (node.type === 'folder') {
      return withActions(group, {
        type: 'folder',
        name: node.name,
        path: node.path,
        depth,
        paths: collectFilePaths(node),
        folder: node.path,
        actions: [],
        hoverActions: [],
      });
    }
    return withActions(group, {
      type: 'file',
      name: node.name,
      path: node.path,
      depth,
      change: node.change,
      paths: [node.path],
      badge: statusBadge(node.change),
      actions: [],
      hoverActions: [],
    });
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

function postOpenDiff(root: string, group: DisplayGroup, row: DisplayRow): void {
  post({
    type: 'openFile',
    payload: {
      root,
      path: row.path,
      revision: group.isWorkingCopy ? '@' : group.changeId,
      isWorkingCopy: group.isWorkingCopy,
      status: row.change?.status,
    },
  });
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
  if (props.state.openDiffOnClick || row.change?.status === 'deleted') {
    postOpenDiff(snapshot.root, group, row);
    return;
  }
  post({ type: 'openWorkingFile', payload: { root: snapshot.root, path: row.path } });
}

function runRowAction(group: DisplayGroup, row: DisplayRow, action: ChangesActionId): void {
  const snapshot = props.state.changes;
  if (!snapshot) {
    return;
  }
  const root = snapshot.root;
  const revision = group.isWorkingCopy ? '@' : group.changeId;
  switch (action) {
    case 'openFile':
      post({ type: 'openWorkingFile', payload: { root, path: row.path } });
      return;
    case 'openDiff':
      postOpenDiff(root, group, row);
      return;
    case 'restore':
      post({ type: 'restore', payload: { root, revision, paths: row.paths } });
      return;
    case 'squashFilesIntoAncestor':
      post({ type: 'squashFiles', payload: { root, revision, paths: row.paths, target: 'ancestor' } });
      return;
    case 'squashFilesIntoParent':
      post({ type: 'squashFiles', payload: { root, revision, paths: row.paths, target: 'parent' } });
      return;
    case 'squashFilesIntoChild':
      post({ type: 'squashFiles', payload: { root, revision, paths: row.paths, target: 'child' } });
      return;
    case 'splitAbove':
    case 'splitBelow':
      post({
        type: 'splitFile',
        payload: {
          root,
          path: row.path,
          revision,
          placement: action === 'splitAbove' ? 'above' : 'below',
        },
      });
      return;
    case 'untrack':
      post({ type: 'untrack', payload: { root, paths: row.paths, folder: row.folder } });
      return;
    default:
      return;
  }
}

function runGroupAction(group: DisplayGroup, action: ChangesActionId): void {
  const snapshot = props.state.changes;
  if (!snapshot) {
    return;
  }
  const root = snapshot.root;
  const revision = group.kind === 'working-copy' ? '@' : group.changeId;
  switch (action) {
    case 'absorb':
      post({ type: 'absorb', payload: { root } });
      return;
    case 'abandon':
      post({ type: 'abandon', payload: { root, revision } });
      return;
    case 'squashRevisionIntoParent':
      post({ type: 'squashRevision', payload: { root, revision, target: 'parent' } });
      return;
    case 'squashRevisionIntoAncestor':
      post({ type: 'squashRevision', payload: { root, revision, target: 'ancestor' } });
      return;
    case 'showDetails':
      post({ type: 'showDetails', payload: { root, revision } });
      return;
    case 'edit':
      post({ type: 'edit', payload: { root, revision } });
      return;
    default:
      return;
  }
}

function openMenu(event: MouseEvent, group: DisplayGroup, row: DisplayRow): void {
  if (rowActions(group, row).length === 0) {
    return;
  }
  menu.value = { x: event.clientX, y: event.clientY, kind: 'row', group, row };
}

function openGroupMenu(event: MouseEvent, group: DisplayGroup): void {
  if (group.actions.length === 0) {
    return;
  }
  menu.value = { x: event.clientX, y: event.clientY, kind: 'group', group };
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
  const actions = current.kind === 'row' ? rowActions(current.group, current.row) : current.group.actions;
  return toMenuEntries(actions).map((entry) => ({
    label: entry.label,
    action: entry.action,
    icon: entry.icon,
    danger: entry.danger,
    separatorBefore: entry.separatorBefore,
  }));
});

function onMenuSelect(action: string): void {
  const current = menu.value;
  menu.value = undefined;
  if (!current) {
    return;
  }
  const actionId = action as ChangesActionId;
  if (current.kind === 'row') {
    runRowAction(current.group, current.row, actionId);
  } else {
    runGroupAction(current.group, actionId);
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
          <div
            class="group-header"
            role="button"
            tabindex="0"
            @click="toggleGroup(group)"
            @contextmenu.prevent="openGroupMenu($event, group)"
          >
            <i
              class="codicon"
              :class="group.open ? 'codicon-chevron-down' : 'codicon-chevron-right'"
              aria-hidden="true"
            ></i>
            <span class="group-label" :title="group.description || group.title">
              <span class="group-revision" :class="{ 'group-revision-current': group.kind === 'working-copy' }">{{
                group.revisionLabel
              }}</span>
              <span class="group-title">{{ group.title }}</span>
            </span>
            <div class="group-actions-row">
              <div
                v-if="group.hoverActions.length > 0"
                class="group-hover-actions"
                role="toolbar"
                aria-label="Group Actions"
              >
                <button
                  v-for="action in group.hoverActions"
                  :key="action.id"
                  type="button"
                  class="hover-action-button"
                  :class="{ danger: action.danger }"
                  :title="action.label"
                  :aria-label="action.label"
                  :data-testid="`jvl-group-action-${action.id}`"
                  @click.stop="runGroupAction(group, action.id)"
                >
                  <i v-if="action.icon" class="codicon" :class="action.icon" aria-hidden="true"></i>
                </button>
              </div>
              <span class="count-badge">{{ group.changes.length }}</span>
            </div>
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
                <div v-if="row.hoverActions.length > 0" class="hover-actions" role="toolbar" aria-label="File Actions">
                  <button
                    v-for="action in row.hoverActions"
                    :key="action.id"
                    type="button"
                    class="hover-action-button"
                    :class="{ danger: action.danger }"
                    :title="action.label"
                    :aria-label="action.label"
                    :data-testid="`jvl-change-action-${action.id}`"
                    @click.stop="runRowAction(group, row, action.id)"
                  >
                    <i v-if="action.icon" class="codicon" :class="action.icon" aria-hidden="true"></i>
                  </button>
                </div>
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

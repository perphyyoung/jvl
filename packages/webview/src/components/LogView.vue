<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { computeGraphRows, type GraphRowLayout } from '@shared/graph';
import type { JjLogEntry, JvlWebviewState } from '@shared/types';
import { post } from '../bridge';
import ContextMenu, { type ContextMenuItem } from './ContextMenu.vue';

const LANE_WIDTH = 16;
const ROW_HEIGHT = 24;
const LANE_PADDING = 8;
const NODE_RADIUS = 4;
const LANE_COLORS = ['#3794ff', '#89d185', '#cca700', '#f14c4c', '#b180d7', '#4ec9b0', '#d18616', '#d16d9e'];

const props = defineProps<{ state: JvlWebviewState }>();
const menu = ref<{ x: number; y: number; entry: JjLogEntry } | undefined>(undefined);

const entries = computed<JjLogEntry[]>(() => props.state.log?.entries ?? []);
const rows = computed<GraphRowLayout[]>(() => computeGraphRows(entries.value));

watch(
  () => props.state.seq,
  () => {
    menu.value = undefined;
  },
);

type LogAction =
  | 'newChild'
  | 'edit'
  | 'setBookmark'
  | 'advanceBookmark'
  | 'advanceBookmarkAndUpload'
  | 'upload'
  | 'abandon';

const LOG_ACTIONS: readonly LogAction[] = [
  'newChild',
  'edit',
  'setBookmark',
  'advanceBookmark',
  'advanceBookmarkAndUpload',
  'upload',
  'abandon',
];

const menuItems = computed<ContextMenuItem[]>(() => {
  const current = menu.value;
  if (!current) {
    return [];
  }
  const items: ContextMenuItem[] = [{ label: 'New', action: 'newChild', icon: 'codicon-plus' }];
  if (canEdit(current.entry)) {
    items.push({ label: 'Edit', action: 'edit', icon: 'codicon-edit' });
  }
  items.push(
    { label: 'Set Bookmark', action: 'setBookmark', icon: 'codicon-bookmark' },
    { label: 'Advance Bookmark', action: 'advanceBookmark', icon: 'codicon-bookmark' },
  );
  if (canUpload(current.entry)) {
    items.push(
      { label: 'Advance Bookmark & Upload', action: 'advanceBookmarkAndUpload', icon: 'codicon-cloud-upload' },
      { label: 'Upload', action: 'upload', icon: 'codicon-cloud-upload' },
    );
  }
  if (canAbandon(current.entry)) {
    items.push({
      label: 'Abandon',
      action: 'abandon',
      icon: 'codicon-trash',
      danger: true,
      separatorBefore: true,
    });
  }
  return items;
});

function canEdit(entry: JjLogEntry): boolean {
  return entry.is_immutable !== true && entry.is_current_working_copy !== true;
}

function canUpload(entry: JjLogEntry): boolean {
  return entry.is_immutable !== true;
}

function canAbandon(entry: JjLogEntry): boolean {
  return entry.is_immutable !== true;
}

function actionRevision(entry: JjLogEntry, action: LogAction): string {
  if ((action === 'upload' || action === 'advanceBookmarkAndUpload') && entry.is_current_working_copy === true) {
    return '@';
  }
  return entry.change_id;
}

function openDetails(entry: JjLogEntry): void {
  if (!props.state.focusedRoot) {
    return;
  }
  post({
    type: 'openCommitDetails',
    payload: { root: props.state.focusedRoot, changeId: entry.change_id },
  });
}

function runAction(entry: JjLogEntry, action: LogAction): void {
  if (!props.state.focusedRoot) {
    return;
  }
  post({
    type: action,
    payload: { root: props.state.focusedRoot, revision: actionRevision(entry, action) },
  });
}

function openMenu(event: MouseEvent, entry: JjLogEntry): void {
  menu.value = { x: event.clientX, y: event.clientY, entry };
}

function onMenuSelect(action: string): void {
  const current = menu.value;
  menu.value = undefined;
  if (!current) {
    return;
  }
  if (LOG_ACTIONS.includes(action as LogAction)) {
    runAction(current.entry, action as LogAction);
  }
}

function laneColor(lane: number): string {
  return LANE_COLORS[lane % LANE_COLORS.length];
}

function nodeX(row: GraphRowLayout): number {
  return row.lane * LANE_WIDTH + LANE_PADDING;
}

function laneX(lane: number): number {
  return lane * LANE_WIDTH + LANE_PADDING;
}

function parentPath(row: GraphRowLayout, parentLane: number): string {
  const x1 = nodeX(row);
  const x2 = laneX(parentLane);
  if (x1 === x2) {
    return `M ${x1} ${ROW_HEIGHT / 2} L ${x2} ${ROW_HEIGHT}`;
  }
  return `M ${x1} ${ROW_HEIGHT / 2} C ${x1} ${ROW_HEIGHT * 0.75}, ${x2} ${ROW_HEIGHT * 0.75}, ${x2} ${ROW_HEIGHT}`;
}

function shortId(entry: JjLogEntry): string {
  return entry.change_id_shortest ?? entry.change_id.slice(0, 8);
}

function firstLine(text: string): string {
  return text.split('\n', 1)[0].trim();
}

function entryTitle(entry: JjLogEntry): string {
  if (entry.is_root) {
    return 'root()';
  }
  return firstLine(entry.description) || '(no description)';
}
</script>

<template>
  <div class="log-root" data-testid="jvl-log-root">
    <div v-if="props.state.loading && entries.length === 0" class="empty-state">Loading…</div>
    <div v-else-if="!props.state.focusedRoot" class="empty-state">No repository selected.</div>
    <div v-else class="log-body">
      <div class="log-list" role="list">
        <div
          v-for="row in rows"
          :key="row.entry.change_id"
          class="log-row"
          :class="{ immutable: row.entry.is_immutable === true }"
          role="listitem"
          @click="openDetails(row.entry)"
          @contextmenu.prevent="openMenu($event, row.entry)"
        >
          <svg class="graph-cell" :width="row.columns * LANE_WIDTH" :height="ROW_HEIGHT">
            <template v-for="(id, lane) in row.before" :key="`v-${lane}`">
              <line
                v-if="id"
                :x1="laneX(lane)"
                :y1="0"
                :x2="laneX(lane)"
                :y2="ROW_HEIGHT"
                :stroke="laneColor(lane)"
                stroke-width="1.5"
                opacity="0.55"
              />
            </template>
            <path
              v-for="parentLane in row.parentLanes"
              :key="`p-${parentLane}`"
              :d="parentPath(row, parentLane)"
              :stroke="laneColor(parentLane)"
              stroke-width="1.5"
              fill="none"
            />
            <circle
              :cx="nodeX(row)"
              :cy="ROW_HEIGHT / 2"
              :r="NODE_RADIUS"
              :fill="row.entry.is_current_working_copy ? 'var(--vscode-foreground)' : laneColor(row.lane)"
              :stroke="laneColor(row.lane)"
              stroke-width="1.5"
            />
          </svg>
          <div class="log-content">
            <span class="change-id">{{ shortId(row.entry) }}</span>
            <span class="log-desc" :title="row.entry.description">
              {{ entryTitle(row.entry) }}
            </span>
            <div class="log-hover-actions" role="toolbar" aria-label="Commit Actions">
              <button
                type="button"
                class="hover-action-button"
                title="New Child"
                aria-label="New Child"
                data-testid="jvl-log-action-newChild"
                @click.stop="runAction(row.entry, 'newChild')"
              >
                <i class="codicon codicon-plus" aria-hidden="true"></i>
              </button>
              <button
                v-if="canEdit(row.entry)"
                type="button"
                class="hover-action-button"
                title="Edit Commit"
                aria-label="Edit Commit"
                data-testid="jvl-log-action-edit"
                @click.stop="runAction(row.entry, 'edit')"
              >
                <i class="codicon codicon-edit" aria-hidden="true"></i>
              </button>
            </div>
            <span class="chips">
              <span v-if="row.entry.is_current_working_copy" class="chip chip-working">@</span>
              <span
                v-for="bookmark in row.entry.bookmarks"
                :key="`b-${bookmark.name}-${bookmark.remote ?? ''}`"
                class="chip"
                :class="bookmark.remote ? 'chip-remote' : 'chip-bookmark'"
              >
                {{ bookmark.name }}
              </span>
              <span v-for="tag in row.entry.tags ?? []" :key="`t-${tag}`" class="chip chip-tag">
                {{ tag }}
              </span>
              <span v-if="row.entry.conflict" class="chip chip-conflict">conflict</span>
            </span>
          </div>
        </div>
      </div>
    </div>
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

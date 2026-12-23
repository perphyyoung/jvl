<script setup lang="ts">
import { ref, watch } from 'vue';
import type { JvlWebviewState, RepoRow } from '@shared/types';
import { post } from '../bridge';
import ContextMenu, { type ContextMenuItem } from './ContextMenu.vue';

const props = defineProps<{ state: JvlWebviewState }>();
const menu = ref<{ x: number; y: number; row: RepoRow } | undefined>(undefined);
const menuItems: ContextMenuItem[] = [{ label: 'Untrack Repository', action: 'untrack', danger: true }];

watch(
  () => props.state.seq,
  () => {
    menu.value = undefined;
  },
);

function focus(root: string): void {
  post({ type: 'focusRepository', payload: { root } });
}

function openMenu(event: MouseEvent, row: RepoRow): void {
  menu.value = { x: event.clientX, y: event.clientY, row };
}

function onMenuSelect(action: string): void {
  const current = menu.value;
  menu.value = undefined;
  if (!current) {
    return;
  }
  if (action === 'untrack') {
    post({ type: 'untrackRepository', payload: { root: current.row.root } });
  }
}
</script>

<template>
  <div class="repos-root" data-testid="jvl-repos-root">
    <div v-if="props.state.reposLoading" class="empty-state" data-testid="jvl-repos-loading">Loading repositories…</div>
    <div v-else-if="props.state.repos.length === 0" class="empty-state" data-testid="jvl-repos-empty">
      No Jujutsu repositories detected.
    </div>
    <div v-else class="repo-list" role="list">
      <div
        v-for="repo in props.state.repos"
        :key="repo.root"
        class="repo-row"
        :class="{ 'is-focused': repo.isFocused }"
        role="listitem"
        data-testid="jvl-repo-row"
        @click="focus(repo.root)"
        @contextmenu.prevent="openMenu($event, repo)"
      >
        <span class="repo-entry" :title="repo.root">
          <i class="codicon codicon-repo" aria-hidden="true"></i>
          <span class="repo-name">{{ repo.name }}</span>
        </span>
        <span
          v-if="repo.unpushedCount !== undefined && repo.unpushedCount > 0"
          class="repo-unpushed"
          :title="`${repo.unpushedCount} commits not pushed`"
          data-testid="jvl-repo-unpushed"
        >
          ↑{{ repo.unpushedCount >= 100 ? '99+' : repo.unpushedCount }}
        </span>
        <span v-if="repo.conflictCount > 0" class="badge badge-conflict" :title="`${repo.conflictCount} conflicts`">
          {{ repo.conflictCount }}
        </span>
        <span v-if="repo.changeCount === undefined" class="badge badge-pending" aria-hidden="true"></span>
        <span v-else-if="repo.changeCount > 0" class="badge" :title="`${repo.changeCount} changes`">
          {{ repo.changeCount }}
        </span>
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

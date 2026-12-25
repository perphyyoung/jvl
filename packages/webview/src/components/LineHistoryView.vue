<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { clipDetail, shortSha, type LineHistoryEntry } from '@shared/line-history';
import type { LineHistoryState } from '@shared/types';
import { post } from '../bridge';

const PAGE_SIZE = 10;

const props = defineProps<{ state: LineHistoryState }>();
const visible = ref(PAGE_SIZE);
const visibleEntries = computed(() => props.state.entries.slice(0, visible.value));
const remaining = computed(() => Math.max(0, props.state.entries.length - visible.value));

watch(
  () => props.state.seq,
  () => {
    visible.value = PAGE_SIZE;
  },
);

function loadMore(): void {
  visible.value = Math.min(visible.value + PAGE_SIZE, props.state.entries.length);
}

function openEntry(entry: LineHistoryEntry): void {
  post({ type: 'openEntry', payload: { sha: entry.sha } });
}

function entrySummary(entry: LineHistoryEntry): string {
  return entry.summary.trim() || '(no description)';
}

function entryDate(entry: LineHistoryEntry): string {
  return entry.date.slice(0, 10);
}
</script>

<template>
  <div class="line-history-root" data-testid="line-history-root">
    <header class="line-history-header">
      <span class="line-history-title">Line History</span>
      <span class="line-history-target">{{ props.state.path }}:{{ props.state.line }}</span>
      <span class="line-history-count">{{ props.state.entries.length }} commits</span>
    </header>
    <div v-if="visibleEntries.length === 0" class="empty-state">No line history.</div>
    <div v-else class="line-history-list" data-testid="line-history-list">
      <button
        v-for="entry in visibleEntries"
        :key="entry.sha"
        type="button"
        class="line-history-row"
        data-testid="line-history-row"
        @click="openEntry(entry)"
      >
        <span class="line-history-main">
          <span class="line-history-sha">{{ shortSha(entry.sha) }}</span>
          <span class="line-history-summary">{{ entrySummary(entry) }}</span>
        </span>
        <span v-if="entry.text" class="line-history-text">{{ clipDetail(entry.text) }}</span>
        <span class="line-history-meta">{{ entry.author }} · {{ entryDate(entry) }}</span>
      </button>
    </div>
    <footer v-if="remaining > 0" class="line-history-footer">
      <button type="button" class="line-history-more" data-testid="line-history-more" @click="loadMore">
        Load {{ Math.min(PAGE_SIZE, remaining) }} more ({{ remaining }} remaining)
      </button>
    </footer>
  </div>
</template>

<style scoped>
.line-history-root {
  display: flex;
  flex-direction: column;
  height: 100vh;
  overflow: hidden;
  background: var(--vscode-editor-background);
  color: var(--vscode-editor-foreground);
  font-family: var(--vscode-font-family);
  font-size: var(--vscode-font-size);
}

.line-history-header {
  display: flex;
  align-items: baseline;
  gap: 10px;
  padding: 10px 14px;
  border-bottom: 1px solid var(--vscode-panel-border);
}

.line-history-title {
  font-weight: 600;
}

.line-history-target {
  overflow: hidden;
  color: var(--vscode-descriptionForeground);
  font-family: var(--vscode-editor-font-family);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.line-history-count {
  margin-left: auto;
  color: var(--vscode-descriptionForeground);
  font-size: 0.9em;
  white-space: nowrap;
}

.line-history-list {
  flex: 1;
  overflow-y: auto;
  padding: 4px 0;
}

.line-history-row {
  display: flex;
  flex-direction: column;
  gap: 2px;
  width: 100%;
  padding: 6px 14px;
  border: none;
  background: transparent;
  color: inherit;
  cursor: pointer;
  font: inherit;
  text-align: left;
}

.line-history-row:hover,
.line-history-row:focus-visible {
  background: var(--vscode-list-hoverBackground);
  outline: none;
}

.line-history-main {
  display: flex;
  align-items: baseline;
  gap: 8px;
  min-width: 0;
}

.line-history-sha {
  flex-shrink: 0;
  color: var(--vscode-textLink-foreground);
  font-family: var(--vscode-editor-font-family);
}

.line-history-summary,
.line-history-text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.line-history-text {
  color: var(--vscode-editor-foreground);
  font-family: var(--vscode-editor-font-family);
  opacity: 0.9;
}

.line-history-meta {
  color: var(--vscode-descriptionForeground);
  font-size: 0.9em;
}

.line-history-footer {
  padding: 8px 14px;
  border-top: 1px solid var(--vscode-panel-border);
}

.line-history-more {
  padding: 4px 10px;
  border: none;
  background: var(--vscode-button-secondaryBackground);
  color: var(--vscode-button-secondaryForeground);
  cursor: pointer;
}

.line-history-more:hover {
  background: var(--vscode-button-secondaryHoverBackground);
}
</style>

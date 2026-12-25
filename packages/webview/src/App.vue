<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue';
import type { CommitDetailsState, JvlWebviewState, LineHistoryState } from '@shared/types';
import { onHostMessage, post } from './bridge';
import ChangesView from './components/ChangesView.vue';
import CommitDetailsView from './components/CommitDetailsView.vue';
import LineHistoryView from './components/LineHistoryView.vue';
import LogView from './components/LogView.vue';
import ReposView from './components/ReposView.vue';

type WebviewState = JvlWebviewState | CommitDetailsState | LineHistoryState;

const props = defineProps<{ initialState?: WebviewState }>();
const state = ref<WebviewState | undefined>(props.initialState);
let off: (() => void) | undefined;

onMounted(() => {
  off = onHostMessage((raw) => {
    const message = raw as { type?: string; payload?: WebviewState };
    if ((message.type === 'init' || message.type === 'state') && message.payload) {
      const next = message.payload;
      if (state.value && next.seq < state.value.seq) {
        return;
      }
      state.value = next;
    }
  });
  post({ type: 'ready' });
});

onUnmounted(() => off?.());
</script>

<template>
  <div class="jvl-app">
    <template v-if="state">
      <CommitDetailsView v-if="state.mode === 'commitDetails'" :state="state" />
      <LineHistoryView v-else-if="state.mode === 'lineHistory'" :state="state" />
      <ReposView v-else-if="state.mode === 'repos'" :state="state" />
      <ChangesView v-else-if="state.mode === 'changes'" :state="state" />
      <LogView v-else :state="state" />
    </template>
    <div v-else class="empty-state">Loading…</div>
  </div>
</template>

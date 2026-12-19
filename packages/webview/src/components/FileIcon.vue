<script setup lang="ts">
import { computed } from 'vue';
import { getFileIcon } from '../file-icons';

const props = defineProps<{ filename: string }>();
const icon = computed(() => getFileIcon(props.filename));
</script>

<template>
  <span class="file-icon-wrapper" aria-hidden="true">
    <span v-if="icon.type === 'svg'" v-html="icon.svg"></span>
    <span v-else-if="icon.type === 'badge'" class="file-icon-badge" :style="{ color: icon.color }">
      {{ icon.text }}
    </span>
    <i
      v-else
      class="codicon"
      :class="icon.codicon"
      :style="{ color: icon.color, fontSize: '14px' }"
      aria-hidden="true"
    ></i>
  </span>
</template>

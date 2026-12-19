<script setup lang="ts">
import { onMounted, onUnmounted } from 'vue';

export interface ContextMenuItem {
  label: string;
  action: string;
  danger?: boolean;
}

const props = defineProps<{
  x: number;
  y: number;
  items: ContextMenuItem[];
}>();

const emit = defineEmits<{
  select: [action: string];
  close: [];
}>();

function onWindowClick(): void {
  emit('close');
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') {
    emit('close');
  }
}

onMounted(() => {
  window.addEventListener('click', onWindowClick);
  window.addEventListener('keydown', onKeydown);
});

onUnmounted(() => {
  window.removeEventListener('click', onWindowClick);
  window.removeEventListener('keydown', onKeydown);
});
</script>

<template>
  <div class="context-menu" :style="{ left: `${props.x}px`, top: `${props.y}px` }" @click.stop>
    <button
      v-for="item in props.items"
      :key="item.action"
      type="button"
      class="context-menu-item"
      :class="{ danger: item.danger }"
      @click="emit('select', item.action)"
    >
      {{ item.label }}
    </button>
  </div>
</template>

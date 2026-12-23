<script setup lang="ts">
import { nextTick, onMounted, onUnmounted, ref, watch } from 'vue';

export interface ContextMenuItem {
  label: string;
  action: string;
  danger?: boolean;
  icon?: string;
  separatorBefore?: boolean;
}

const MENU_MARGIN = 8;

const props = defineProps<{
  x: number;
  y: number;
  items: ContextMenuItem[];
}>();

const emit = defineEmits<{
  select: [action: string];
  close: [];
}>();

const menuEl = ref<HTMLDivElement | null>(null);
const posX = ref(props.x);
const posY = ref(props.y);

function updatePosition(): void {
  const el = menuEl.value;
  if (!el) {
    return;
  }
  const rect = el.getBoundingClientRect();
  const maxX = window.innerWidth - rect.width - MENU_MARGIN;
  const maxY = window.innerHeight - rect.height - MENU_MARGIN;
  posX.value = Math.max(MENU_MARGIN, Math.min(props.x, maxX));
  posY.value = Math.max(MENU_MARGIN, Math.min(props.y, maxY));
}

function onPointerDown(event: PointerEvent): void {
  if (menuEl.value && !menuEl.value.contains(event.target as Node)) {
    emit('close');
  }
}

function onContextMenu(event: MouseEvent): void {
  if (menuEl.value && !menuEl.value.contains(event.target as Node)) {
    emit('close');
  }
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') {
    event.preventDefault();
    emit('close');
    return;
  }
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault();
    const buttons = Array.from(menuEl.value?.querySelectorAll<HTMLButtonElement>('button.context-menu-item') ?? []);
    if (buttons.length === 0) {
      return;
    }
    const activeIndex = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === 'ArrowDown') {
      buttons[activeIndex < buttons.length - 1 ? activeIndex + 1 : 0].focus();
    } else {
      buttons[activeIndex > 0 ? activeIndex - 1 : buttons.length - 1].focus();
    }
  }
}

watch(
  () => [props.x, props.y],
  () => {
    void nextTick(updatePosition);
  },
  { flush: 'post' },
);

onMounted(() => {
  window.addEventListener('pointerdown', onPointerDown, { capture: true });
  window.addEventListener('contextmenu', onContextMenu, { capture: true });
  window.addEventListener('keydown', onKeydown);
  updatePosition();
  menuEl.value?.focus();
});

onUnmounted(() => {
  window.removeEventListener('pointerdown', onPointerDown, { capture: true });
  window.removeEventListener('contextmenu', onContextMenu, { capture: true });
  window.removeEventListener('keydown', onKeydown);
});
</script>

<template>
  <div
    ref="menuEl"
    class="context-menu"
    data-testid="jvl-context-menu"
    role="menu"
    tabindex="-1"
    :style="{ left: `${posX}px`, top: `${posY}px` }"
    @click.stop
    @contextmenu.prevent
  >
    <template v-for="item in props.items" :key="item.action">
      <div v-if="item.separatorBefore" class="menu-separator" role="separator"></div>
      <button
        type="button"
        class="context-menu-item"
        role="menuitem"
        :class="{ danger: item.danger }"
        :data-testid="`menu-item-${item.action}`"
        @click="emit('select', item.action)"
      >
        <span class="item-icon">
          <i v-if="item.icon" class="codicon" :class="item.icon" aria-hidden="true"></i>
        </span>
        <span class="item-title">{{ item.label }}</span>
      </button>
    </template>
  </div>
</template>

<script setup lang="ts">
import type { DemoStage } from '~~/server/utils/demoGame';

/**
 * Demo match controls on the host: ◀ previous stage · where we are · next stage ▶.
 * Keyboard: ← / → (ignored while the debug menu is open or a field has focus).
 */
const props = defineProps<{
  stages: DemoStage[];
  index: number;
  busy: boolean;
}>();

const emit = defineEmits<{
  step: [dir: 1 | -1];
  exit: [];
}>();

const { open: debugOpen } = useDebug();

const current = computed(() => props.stages[props.index]);
const canBack = computed(() => props.index > 0 && !props.busy);
const canForward = computed(() => props.index >= 0 && props.index < props.stages.length - 1 && !props.busy);

const onKey = (event: KeyboardEvent) => {
  if (debugOpen.value) return;
  const tag = (event.target as HTMLElement | null)?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA') return;
  if (event.key === 'ArrowLeft' && canBack.value) {
    event.preventDefault();
    emit('step', -1);
  } else if (event.key === 'ArrowRight' && canForward.value) {
    event.preventDefault();
    emit('step', 1);
  }
};

onMounted(() => window.addEventListener('keydown', onKey));
onBeforeUnmount(() => window.removeEventListener('keydown', onKey));
</script>

<template>
  <div class="demo-bar" role="toolbar" aria-label="Демо: этапы игры">
    <button type="button" class="demo-btn" :disabled="!canBack" title="Предыдущий этап (←)" @click="emit('step', -1)">◀</button>
    <div class="demo-info">
      <span class="demo-tag">ДЕМО · {{ index + 1 }}/{{ stages.length }}</span>
      <span class="demo-label">{{ current?.label ?? '…' }}</span>
    </div>
    <button type="button" class="demo-btn" :disabled="!canForward" title="Следующий этап (→)" @click="emit('step', 1)">▶</button>
    <button type="button" class="demo-exit" title="Выйти из демо" @click="emit('exit')">✕</button>
  </div>
</template>

<style scoped>
.demo-bar {
  position: fixed;
  left: 50%;
  bottom: 14px;
  z-index: 620;
  translate: -50% 0;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px;
  border: 3px solid #0c234a;
  border-radius: 999px;
  background: #ffffff;
  box-shadow: 0 5px 0 #0c234a;
  font-family: 'Rubik', 'Montserrat', system-ui, sans-serif;
  color: #0c234a;
  opacity: 0.35;
  transition: opacity 0.2s ease;
}

.demo-bar:hover,
.demo-bar:focus-within {
  opacity: 1;
}

.demo-btn {
  width: 40px;
  height: 40px;
  border-radius: 999px;
  background: #0c234a;
  color: #ffffff;
  font-size: 16px;
  font-weight: 900;
  transition: transform 0.12s ease, opacity 0.2s ease;
}

.demo-btn:not(:disabled):hover {
  transform: scale(1.08);
}

.demo-btn:disabled {
  opacity: 0.25;
  cursor: default;
}

.demo-info {
  display: flex;
  flex-direction: column;
  align-items: center;
  min-width: 280px;
  max-width: 46vw;
  padding: 0 6px;
  line-height: 1.15;
}

.demo-tag {
  font-size: 10px;
  font-weight: 900;
  letter-spacing: 0.14em;
  color: #ff2e8c;
}

.demo-label {
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 14px;
  font-weight: 800;
}

.demo-exit {
  width: 30px;
  height: 30px;
  margin-right: 4px;
  border-radius: 999px;
  color: #0c234a;
  font-size: 13px;
  font-weight: 900;
  opacity: 0.5;
}

.demo-exit:hover {
  opacity: 1;
}
</style>

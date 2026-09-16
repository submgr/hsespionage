<script setup lang="ts">
import { hasDebugRuntime, useDebugRuntime } from '../registry';

const { previewActive } = useDebug();

const asHost = ref(false);

watch(asHost, (v) => {
  if (!hasDebugRuntime()) return;
  useDebugRuntime().setHostView(v);
});

onMounted(() => {
  if (hasDebugRuntime()) asHost.value = useDebugRuntime().isHostView();
});

const exitPreview = () => {
  if (!hasDebugRuntime()) return;
  useDebugRuntime().exitPreview();
  asHost.value = false;
};
</script>

<template>
  <div class="space-y-3">
    <div class="flex gap-1">
      <button
        class="flex-1 py-2 rounded-lg text-[11px] font-black"
        :class="!asHost ? 'bg-yellow-400 text-black' : 'bg-white/10'"
        @click="asHost = false"
      >
        Игрок
      </button>
      <button
        class="flex-1 py-2 rounded-lg text-[11px] font-black"
        :class="asHost ? 'bg-yellow-400 text-black' : 'bg-white/10'"
        @click="asHost = true"
      >
        Хост
      </button>
    </div>
    <p class="text-[11px] text-purple-200 leading-snug">
      Фон курицы показывается только у игрока. Для проверки: Игрок → Лобби или Вопрос.
    </p>
    <button
      v-if="previewActive"
      class="w-full py-2 rounded-lg bg-red-500/80 hover:bg-red-500 text-[11px] font-black"
      @click="exitPreview"
    >
      Выйти из превью
    </button>
  </div>
</template>

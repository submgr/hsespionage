<script setup lang="ts">
import { hasDebugRuntime, useDebugRuntime } from '../registry';

const { previewActive } = useDebug();

const asHost = ref(false);
const showReconnect = ref(false);

watch(asHost, (v) => {
  if (!hasDebugRuntime()) return;
  useDebugRuntime().setHostView(v);
  if (showReconnect.value) {
    useDebugRuntime().setReconnectPreview(true);
  }
});

watch(showReconnect, (v) => {
  if (!hasDebugRuntime()) return;
  useDebugRuntime().setReconnectPreview(v);
});

onMounted(() => {
  if (!hasDebugRuntime()) return;
  const runtime = useDebugRuntime();
  asHost.value = runtime.isHostView();
  showReconnect.value = runtime.isReconnectPreview();
});

const exitPreview = () => {
  if (!hasDebugRuntime()) return;
  useDebugRuntime().exitPreview();
  asHost.value = false;
  showReconnect.value = false;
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
    <label class="flex items-center gap-2 text-xs text-emerald-200 cursor-pointer select-none">
      <input v-model="showReconnect" type="checkbox" class="accent-emerald-400">
      Вкладка переподключения
    </label>
    <p class="text-[11px] text-purple-200/80 leading-snug -mt-1">
      Показывает фейковую сессию на лендинге (комната TEST).
    </p>
    <button
      v-if="previewActive || showReconnect"
      class="w-full py-2 rounded-lg bg-red-500/80 hover:bg-red-500 text-[11px] font-black"
      @click="exitPreview"
    >
      Выйти из превью
    </button>
  </div>
</template>

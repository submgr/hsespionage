<script setup lang="ts">
import { getDebugPanels } from '~/debug/registry';

const { unlocked, open, toggle } = useDebug();
const panels = getDebugPanels();
const activeId = ref<string | null>(null);

watch(panels, (list) => {
  if (!activeId.value && list[0]) activeId.value = list[0].id;
}, { immediate: true });

const active = computed(() => panels.value.find(p => p.id === activeId.value) ?? panels.value[0]);
</script>

<template>
  <ClientOnly>
    <div v-if="unlocked" class="contents">
      <button
        type="button"
        class="fixed bottom-4 right-4 z-[210] w-12 h-12 rounded-full bg-yellow-400 text-black font-black border-4 border-black shadow-[4px_4px_0_0_#000] hover:scale-105 transition-transform"
        title="Debug menu"
        @click="toggle"
      >
        DBG
      </button>

      <div
        v-if="open"
        class="fixed bottom-20 right-4 z-[210] w-[min(92vw,320px)] max-h-[70vh] overflow-hidden rounded-2xl border-4 border-black bg-[#1a1030] text-white shadow-[6px_6px_0_0_#000] flex flex-col"
      >
        <div class="flex items-center justify-between px-3 py-2 border-b-2 border-white/10">
          <div class="font-black text-sm tracking-wide">DEBUG</div>
          <button class="text-white/60 hover:text-white text-lg leading-none" @click="open = false">×</button>
        </div>

        <div class="flex gap-1 px-2 pt-2 overflow-x-auto">
          <button
            v-for="panel in panels"
            :key="panel.id"
            class="shrink-0 px-2 py-1 rounded-md text-[10px] font-black uppercase"
            :class="active?.id === panel.id ? 'bg-pink-500' : 'bg-white/10 hover:bg-white/20'"
            @click="activeId = panel.id"
          >
            {{ panel.title }}
          </button>
        </div>

        <div class="p-3 overflow-y-auto">
          <p v-if="active?.description" class="text-[11px] text-purple-300 mb-2">{{ active.description }}</p>
          <component :is="active?.component" v-if="active" />
        </div>
      </div>
    </div>
  </ClientOnly>
</template>

<script setup lang="ts">
/** Thin broadcast bar across the top of the host screen: live badge, join URL, room code, sound toggle. */
defineProps<{
  roomCode: string;
  hostDisplay: string;
  /** Question stage uses the light-blue/yellow broadcast palette instead of the dark one. */
  questionStage: boolean;
  musicStarted: boolean;
  muted: boolean;
}>();

const emit = defineEmits<{ 'toggle-mute': [] }>();
</script>

<template>
  <div
    class="fixed top-0 left-0 right-0 z-40 flex items-center justify-between px-4 sm:px-6 py-2 transition-colors duration-300"
    :class="questionStage
      ? 'bg-[#0c234a] border-b-[3px] border-[#ffe14d] shadow-[0_6px_22px_rgba(8,21,48,0.28)] text-white'
      : 'bg-[#0b031d]/90 backdrop-blur-md border-b-2 border-white/15 shadow-[0_4px_25px_rgba(0,0,0,0.8)] text-white'"
  >
    <!-- Left: Live Badge + Site URL -->
    <div class="flex items-center gap-2.5 sm:gap-3">
      <div class="flex items-center gap-1.5 bg-red-600 text-white text-[10px] sm:text-xs font-black px-2.5 py-0.5 rounded-full uppercase tracking-wider shadow animate-pulse">
        <span class="w-1.5 h-1.5 rounded-full bg-white"></span>
        <span>ЭФИР</span>
      </div>
      <div class="flex items-center gap-1.5 text-xs sm:text-sm font-bold">
        <span
          class="font-bold uppercase text-[10px] sm:text-xs tracking-wider"
          :class="questionStage ? 'text-[#a8c4fa]' : 'text-purple-300'"
        >Играйте на:</span>
        <span
          class="font-mono font-black tracking-wider"
          :class="questionStage ? 'text-[#ffe14d]' : 'text-yellow-300'"
        >{{ hostDisplay }}</span>
      </div>
    </div>

    <!-- Center: HSE SPIONAGE title (hidden on small screens) -->
    <div
      class="hidden md:flex items-center gap-2 text-xs font-black tracking-[0.18em] uppercase"
      :class="questionStage ? 'text-white/80' : 'text-white/60'"
    >
      <span>🕵️‍♂️ ВШЭШПИОНАЖ</span>
    </div>

    <!-- Right: Room Code + Sound toggle -->
    <div class="flex items-center gap-2 sm:gap-3">
      <div
        class="flex items-center gap-2 px-3.5 py-1 rounded-xl font-black"
        :class="questionStage
          ? 'bg-[#ffe14d] text-[#0c234a] shadow-[0_2px_0_#081530]'
          : 'bg-yellow-400 text-black shadow-[0_2px_0_#000] border-2 border-black'"
      >
        <span class="text-[10px] sm:text-xs tracking-wider uppercase font-black">КОД:</span>
        <span class="font-mono text-sm sm:text-lg font-black tracking-widest">{{ roomCode }}</span>
      </div>

      <button
        v-if="musicStarted"
        @click="emit('toggle-mute')"
        class="w-8 h-8 sm:w-9 sm:h-9 rounded-full flex items-center justify-center transition-all hover:scale-105"
        :class="questionStage
          ? 'bg-white/10 hover:bg-white/20'
          : 'bg-black/50 backdrop-blur border border-white/20 hover:bg-white/20'"
        :title="muted ? 'Включить звук' : 'Выключить звук'"
      >
        <span class="text-sm sm:text-base emo">{{ muted ? '🔇' : '🔊' }}</span>
      </button>
    </div>
  </div>
</template>

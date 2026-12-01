<script setup lang="ts">
withDefaults(
  defineProps<{
    side?: 'left' | 'right';
    as?: string;
    clickable?: boolean;
    isWinner?: boolean;
    isLoser?: boolean;
    badge?: string;
    badgeColor?: 'blue' | 'red' | 'purple' | 'green' | 'default';
  }>(),
  {
    side: 'left',
    as: 'div',
    clickable: false,
    isWinner: false,
    isLoser: false,
    badge: '',
    badgeColor: 'default',
  },
);

const emit = defineEmits<{
  click: [e: MouseEvent];
}>();
</script>

<template>
  <component
    :is="as"
    class="relative w-full min-h-[170px] md:min-h-[220px] flex items-center justify-center p-6 md:p-10 select-none transition-all duration-300"
    :class="[
      clickable ? 'cursor-pointer hover:scale-[1.02] active:scale-[0.98]' : '',
      isWinner ? 'scale-[1.04] z-20' : '',
      isLoser ? 'opacity-40 scale-[0.96]' : '',
    ]"
    @click="clickable ? emit('click', $event) : null"
  >
    <!-- Background Deckled Stone / Parchment Slab -->
    <img
      :src="side === 'right' ? '/images/cards/card_answer_right.png' : '/images/cards/card_answer_left.png'"
      alt=""
      class="absolute inset-0 w-full h-full object-fill pointer-events-none select-none transition-all duration-500"
      :class="[
        isWinner
          ? 'filter drop-shadow-[0_0_35px_rgba(74,222,128,0.75)] drop-shadow-[0_14px_28px_rgba(0,0,0,0.5)]'
          : 'filter drop-shadow-[0_14px_28px_rgba(0,0,0,0.45)]',
      ]"
      draggable="false"
    >

    <!-- Content Layer -->
    <div class="relative z-10 w-full flex flex-col items-center justify-center text-center text-[#0c234a] px-3 md:px-8">
      <!-- Optional Badge (e.g. A / B) -->
      <div
        v-if="badge"
        class="w-10 h-10 md:w-12 md:h-12 rounded-full flex items-center justify-center font-black text-xl md:text-2xl mb-3 shadow-md"
        :class="[
          badgeColor === 'blue' ? 'bg-blue-600 text-white' : '',
          badgeColor === 'red' ? 'bg-red-600 text-white' : '',
          badgeColor === 'green' ? 'bg-green-600 text-white' : '',
          badgeColor === 'purple' ? 'bg-purple-600 text-white' : '',
          badgeColor === 'default' ? 'bg-[#0c234a] text-white' : '',
        ]"
      >
        {{ badge }}
      </div>

      <slot />
    </div>
  </component>
</template>

<style scoped>
button {
  appearance: none;
  -webkit-appearance: none;
  border: 0;
  background: transparent;
  font: inherit;
  color: inherit;
  width: 100%;
  text-align: center;
  cursor: pointer;
}

button:focus-visible {
  outline: 3px solid #0c234a;
  outline-offset: 4px;
  border-radius: 16px;
}
</style>

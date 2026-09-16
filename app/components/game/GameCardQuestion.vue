<script setup lang="ts">
withDefaults(
  defineProps<{
    as?: string;
  }>(),
  {
    as: 'div',
  },
);
</script>

<template>
  <component
    :is="as"
    class="relative w-full max-w-[860px] mx-auto min-h-[120px] md:min-h-[150px] flex items-center justify-center p-5 md:p-8 select-none transition-transform"
  >
    <!-- Authentic Parchment Deckled Card Background -->
    <img
      src="/images/cards/card_question.png"
      alt=""
      class="absolute inset-0 w-full h-full object-fill pointer-events-none select-none filter drop-shadow-[0_14px_28px_rgba(0,0,0,0.48)]"
      draggable="false"
    >
    <!-- Content Layer -->
    <div class="relative z-10 w-full text-center text-[#0c234a] px-4 md:px-10">
      <slot />
    </div>
  </component>
</template>

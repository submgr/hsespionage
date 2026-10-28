<script setup lang="ts">
const props = withDefaults(
  defineProps<{
    as?: string;
    unroll?: boolean;
  }>(),
  {
    as: 'div',
    unroll: true,
  },
);

const isUnrolling = ref(props.unroll);

onMounted(() => {
  if (props.unroll) {
    isUnrolling.value = true;
    window.setTimeout(() => {
      isUnrolling.value = false;
    }, 1750);
  }
});
</script>

<template>
  <component
    :is="as"
    class="scroll-card-wrap relative w-full max-w-[860px] mx-auto min-h-[120px] md:min-h-[150px] flex items-center justify-center p-5 md:p-8 select-none"
  >
    <!-- Parchment Unrolling Body (Clipped horizontally from center during unroll) -->
    <div
      class="scroll-body-clip absolute inset-0 w-full h-full"
      :class="{ 'scroll-unroll-active': isUnrolling }"
    >
      <!-- Authentic Parchment Deckled Card Background -->
      <img
        src="/images/cards/card_question.png"
        alt=""
        class="absolute inset-0 w-full h-full object-fill pointer-events-none select-none filter drop-shadow-[0_14px_28px_rgba(0,0,0,0.48)]"
        draggable="false"
      >
      <!-- Content Layer -->
      <div
        class="relative z-10 w-full h-full flex flex-col items-center justify-center text-center text-[#0c234a] px-4 md:px-10"
        :class="{ 'scroll-content-reveal': isUnrolling }"
      >
        <slot />
      </div>
    </div>

    <!-- Left Scroll Roller Cylinder with depth shadow (rolls from center to left edge) -->
    <div
      v-if="isUnrolling"
      class="scroll-roll scroll-roll-left"
      aria-hidden="true"
    >
      <div class="scroll-curl-shadow scroll-curl-shadow-left"></div>
    </div>

    <!-- Right Scroll Roller Cylinder with depth shadow (rolls from center to right edge) -->
    <div
      v-if="isUnrolling"
      class="scroll-roll scroll-roll-right"
      aria-hidden="true"
    >
      <div class="scroll-curl-shadow scroll-curl-shadow-right"></div>
    </div>
  </component>
</template>

<style scoped>
.scroll-card-wrap {
  perspective: 1000px;
}

.scroll-unroll-active {
  animation: scrollUnrollElastic 1.6s cubic-bezier(0.22, 0.85, 0.28, 1) forwards;
  will-change: clip-path, transform;
}

.scroll-content-reveal {
  animation: scrollContentFade 1.6s cubic-bezier(0.22, 0.85, 0.28, 1) forwards;
}

/* Parchment body expands horizontally from center at a smooth, clearly visible pace */
@keyframes scrollUnrollElastic {
  0% {
    clip-path: inset(0 48% 0 48% round 14px);
    transform: scaleY(0.72) scaleX(0.92);
    filter: brightness(0.9);
  }
  /* Brief pause in rolled state so viewer sees the scroll before unfurling */
  12% {
    clip-path: inset(0 47.5% 0 47.5% round 14px);
    transform: scaleY(0.74) scaleX(0.93);
    filter: brightness(0.91);
  }
  /* Halfway unrolled - clearly visible unfurling sheet */
  45% {
    clip-path: inset(0 26% 0 26% round 8px);
    transform: scaleY(0.95) scaleX(0.99);
    filter: brightness(1.01);
  }
  /* Near edges */
  76% {
    clip-path: inset(0 0% 0 0% round 3px);
    transform: scaleY(1.045) scaleX(1.02);
    filter: brightness(1.03);
  }
  /* Elastic bounce / paper tension recoil */
  88% {
    clip-path: inset(0 0% 0 0% round 0px);
    transform: scaleY(0.985) scaleX(0.995);
    filter: brightness(1);
  }
  100% {
    clip-path: inset(0 0% 0 0% round 0px);
    transform: scale(1);
    filter: brightness(1);
  }
}

/* Content reveals smoothly with the unrolling window */
@keyframes scrollContentFade {
  0% {
    opacity: 0;
    transform: scale(0.8);
    filter: blur(5px);
  }
  15% {
    opacity: 0;
    transform: scale(0.85);
    filter: blur(4px);
  }
  45% {
    opacity: 0.45;
    transform: scale(0.94);
    filter: blur(2px);
  }
  75% {
    opacity: 0.95;
    transform: scale(1.015);
    filter: blur(0);
  }
  100% {
    opacity: 1;
    transform: scale(1);
    filter: blur(0);
  }
}

/* 3D Scroll Rollers on the leading edges */
.scroll-roll {
  position: absolute;
  top: -14px;
  bottom: -14px;
  width: 32px;
  z-index: 30;
  pointer-events: none;
  border-radius: 16px;
  background: linear-gradient(
    90deg,
    #6e471f 0%,
    #a87c47 12%,
    #dfc69f 28%,
    #fff8eb 48%,
    #d8ba8d 68%,
    #936734 88%,
    #4a2e10 100%
  );
  box-shadow:
    0 10px 28px rgba(0, 0, 0, 0.65),
    inset 0 3px 6px rgba(255, 255, 255, 0.75),
    inset 0 -3px 6px rgba(0, 0, 0, 0.55);
  will-change: left, right, transform, opacity;
}

/* Wood/brass carved knobs on the top and bottom tips of the roll cylinder */
.scroll-roll::before,
.scroll-roll::after {
  content: '';
  position: absolute;
  left: 50%;
  transform: translateX(-50%);
  width: 18px;
  height: 10px;
  border-radius: 5px;
  background: linear-gradient(90deg, #44270a 0%, #caa675 35%, #fff 52%, #795227 100%);
  box-shadow: 0 3px 6px rgba(0, 0, 0, 0.5);
}
.scroll-roll::before {
  top: -8px;
}
.scroll-roll::after {
  bottom: -8px;
}

/* Trailing curl shadow that moves with each roll cylinder across the paper */
.scroll-curl-shadow {
  position: absolute;
  top: 10px;
  bottom: 10px;
  width: 28px;
  pointer-events: none;
  opacity: 0.55;
}
.scroll-curl-shadow-left {
  right: -24px;
  background: linear-gradient(90deg, rgba(30, 16, 5, 0.65) 0%, rgba(30, 16, 5, 0) 100%);
}
.scroll-curl-shadow-right {
  left: -24px;
  background: linear-gradient(270deg, rgba(30, 16, 5, 0.65) 0%, rgba(30, 16, 5, 0) 100%);
}

.scroll-roll-left {
  animation: rollMoveLeft 1.6s cubic-bezier(0.22, 0.85, 0.28, 1) forwards;
}

.scroll-roll-right {
  animation: rollMoveRight 1.6s cubic-bezier(0.22, 0.85, 0.28, 1) forwards;
}

/* Left roll travels smoothly from center line to left margin */
@keyframes rollMoveLeft {
  0% {
    left: calc(50% - 16px);
    opacity: 1;
    transform: scaleY(0.72) scaleX(1);
  }
  12% {
    left: calc(50% - 16px);
    opacity: 1;
    transform: scaleY(0.74) scaleX(1.02);
  }
  45% {
    left: calc(26% - 16px);
    opacity: 1;
    transform: scaleY(0.95) scaleX(1);
  }
  76% {
    left: -14px;
    opacity: 1;
    transform: scaleY(1.045) scaleX(1.04);
  }
  88% {
    left: -10px;
    opacity: 0.8;
    transform: scaleY(0.985) scaleX(0.98);
  }
  100% {
    left: -6px;
    opacity: 0;
    transform: scaleY(1) scaleX(0.95);
  }
}

/* Right roll travels smoothly from center line to right margin */
@keyframes rollMoveRight {
  0% {
    right: calc(50% - 16px);
    opacity: 1;
    transform: scaleY(0.72) scaleX(1);
  }
  12% {
    right: calc(50% - 16px);
    opacity: 1;
    transform: scaleY(0.74) scaleX(1.02);
  }
  45% {
    right: calc(26% - 16px);
    opacity: 1;
    transform: scaleY(0.95) scaleX(1);
  }
  76% {
    right: -14px;
    opacity: 1;
    transform: scaleY(1.045) scaleX(1.04);
  }
  88% {
    right: -10px;
    opacity: 0.8;
    transform: scaleY(0.985) scaleX(0.98);
  }
  100% {
    right: -6px;
    opacity: 0;
    transform: scaleY(1) scaleX(0.95);
  }
}
</style>

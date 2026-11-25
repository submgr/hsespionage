<script setup lang="ts">
import { TOPIC_WHEEL_LABELS, topicColor, topicIcon, topicTextColor } from '~/utils/topicColors';
import { TOPIC_WHEEL_INTRO_MS, TOPIC_WHEEL_SPIN_MS } from '~/utils/topicWheel';

/**
 * Phone mirror of the host's topic wheel: a chip that flicks through topics,
 * slowing down like the wheel, and lands on `topic` once the parent reveals it.
 * The reveal itself is driven by the parent's shared timeline, so it happens
 * together with the TV.
 */
const props = defineProps<{
  /** Empty while the wheel is spinning; the chosen topic once it locks. */
  topic: string;
}>();

const shown = ref<string>(TOPIC_WHEEL_LABELS[0]);
const landed = ref(false);
let timer = 0;

const stop = () => {
  if (timer) window.clearTimeout(timer);
  timer = 0;
};

const spin = () => {
  stop();
  landed.value = false;
  const startedAt = performance.now();
  let i = Math.floor(Math.random() * TOPIC_WHEEL_LABELS.length);
  const tick = () => {
    i = (i + 1) % TOPIC_WHEEL_LABELS.length;
    shown.value = TOPIC_WHEEL_LABELS[i]!;
    // Same shape as the host wheel: fast while it races, braking towards the reveal.
    const t = Math.min(1, (performance.now() - startedAt) / (TOPIC_WHEEL_INTRO_MS + TOPIC_WHEEL_SPIN_MS));
    timer = window.setTimeout(tick, 70 + 380 * t * t);
  };
  timer = window.setTimeout(tick, TOPIC_WHEEL_INTRO_MS);
};

watch(
  () => props.topic,
  (topic) => {
    if (topic) {
      stop();
      shown.value = topic;
      landed.value = true;
      // Browsers refuse (and log) vibration before the first tap, e.g. right after a reload.
      if (navigator.userActivation?.hasBeenActive) {
        try { navigator.vibrate?.(40); } catch { /* not supported */ }
      }
    } else {
      spin();
    }
  },
  { immediate: true },
);

onBeforeUnmount(stop);

const color = computed(() => topicColor(shown.value));
</script>

<template>
  <div class="ptt" :class="{ 'is-landed': landed }">
    <div
      :key="landed ? `landed-${shown}` : 'spin'"
      class="ptt-chip"
      :style="{ background: color, color: topicTextColor(color) }"
    >
      <span class="ptt-icon emo">{{ topicIcon(shown) }}</span>
      <span class="ptt-label">{{ shown }}</span>
    </div>
  </div>
</template>

<style scoped>
.ptt {
  display: flex;
  justify-content: center;
  margin: 2px 0 14px;
}

.ptt-chip {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-width: 190px;
  justify-content: center;
  padding: 9px 18px;
  border-radius: 999px;
  border: 2.5px solid #0c234a;
  box-shadow: 0 3px 0 #0c234a;
  font-weight: 900;
  font-size: 17px;
  letter-spacing: 0.04em;
  text-transform: uppercase;
}

.ptt:not(.is-landed) .ptt-chip {
  opacity: 0.9;
}

.ptt.is-landed .ptt-chip {
  animation: ptt-land 0.55s cubic-bezier(0.22, 1.5, 0.36, 1) both;
}

.ptt-icon {
  font-size: 20px;
  line-height: 1;
}

@keyframes ptt-land {
  0% { transform: scale(0.7); }
  60% { transform: scale(1.12); }
  100% { transform: scale(1); }
}
</style>

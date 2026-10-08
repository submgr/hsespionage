<script setup lang="ts">
const props = defineProps<{
  name: string
}>()

const box = ref<HTMLElement | null>(null)
const track = ref<HTMLElement | null>(null)
const overflow = ref(false)
const shift = ref(0)
const duration = ref(4)
let observer: ResizeObserver | null = null

const measure = () => {
  const outer = box.value
  const inner = track.value
  if (!outer || !inner) return
  const width = outer.clientWidth
  // Hidden / collapsed boxes report 0 — don't treat that as overflow or the
  // name gets translated completely off-screen once it becomes visible.
  if (width < 4) {
    overflow.value = false
    return
  }
  const extra = inner.scrollWidth - width
  overflow.value = extra > 2
  shift.value = Math.ceil(extra)
  duration.value = Math.max(3.2, extra / 24)
}

watch(() => props.name, async () => {
  overflow.value = false
  await nextTick()
  measure()
})

onMounted(() => {
  measure()
  if (typeof ResizeObserver !== 'undefined' && box.value) {
    observer = new ResizeObserver(() => measure())
    observer.observe(box.value)
  }
})

onBeforeUnmount(() => {
  observer?.disconnect()
})
</script>

<template>
  <span ref="box" class="scrolling-name" :class="{ 'is-overflow': overflow }">
    <span
      ref="track"
      class="scrolling-name-track"
      :style="overflow ? { '--marquee-shift': `-${shift}px`, '--marquee-duration': `${duration}s` } : undefined"
    >{{ name }}</span>
  </span>
</template>

<style scoped>
.scrolling-name {
  display: block;
  width: 100%;
  max-width: 100%;
  min-width: 0;
  overflow: hidden;
  text-align: inherit;
  white-space: nowrap;
}

.scrolling-name-track {
  display: inline-block;
  max-width: none;
  white-space: nowrap;
}

.is-overflow .scrolling-name-track {
  animation: scrolling-name-pan var(--marquee-duration, 4s) ease-in-out infinite alternate;
}

@keyframes scrolling-name-pan {
  0%, 14% { transform: translateX(0); }
  86%, 100% { transform: translateX(var(--marquee-shift)); }
}
</style>

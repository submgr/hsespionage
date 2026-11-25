<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { synthChime, synthComicPop, synthTap, synthWhoosh } from '~/utils/soundSynthesizer'
import { TOPIC_WHEEL_LABELS, topicColor, topicIcon, topicKey } from '~/utils/topicColors'
import { TOPIC_WHEEL_INTRO_MS, TOPIC_WHEEL_SPIN_MS } from '~/utils/topicWheel'

interface WheelSlot {
  uid: number
  label: string
  icon: string
  color: string
  isTarget: boolean
}

const props = defineProps<{
  active: boolean
  targetTopic: string
  roundLabel: string
  roundTitle: string
  /** 1-based number of the upcoming question within the round. */
  questionNumber?: number
  questionCount?: number
  frozen?: boolean
  spinKey: number
  muted: boolean
}>()

const emit = defineEmits<{
  locked: []
}>()

const SPIN_MS = TOPIC_WHEEL_SPIN_MS
const WHEEL_RADIUS_U = 225
const SLOT_ANGLE_DEG = 5.4
const TOTAL_STEPS = 28
const START_POS = 4
const TARGET_POS = START_POS + TOTAL_STEPS // 32
const TOTAL_SLOTS = TARGET_POS + 5 // buffer past target so right edge always stays full

// Rim of the (mostly off-screen) wheel, in --u units relative to the top of .tw-wheel-zone.
// Must match .tw-rim-arc: width 2 × RIM_RADIUS_U, top RIM_TOP_U.
const RIM_RADIUS_U = 228
const RIM_TOP_U = -1.5
// Cards are fully opaque up to this angle and gone by EDGE_FADE_END_DEG, so cards that
// would be clipped by the screen edge fade out instead of being cut in half.
const EDGE_FADE_START_DEG = 6.5
const EDGE_FADE_END_DEG = 12.5

const TOPIC_CATALOG = TOPIC_WHEEL_LABELS.map((label) => ({
  label,
  icon: topicIcon(label),
  color: topicColor(label),
}))

const buildWheelSlots = (targetRaw: string): WheelSlot[] => {
  const targetLabel = targetRaw.trim() || 'Вопрос'
  const targetKey = topicKey(targetLabel)

  const pool = TOPIC_CATALOG.filter((item) => topicKey(item.label) !== targetKey)
  const shuffled = [...pool]
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[shuffled[i], shuffled[j]] = [shuffled[j]!, shuffled[i]!]
  }

  const list: WheelSlot[] = []
  let cursor = 0
  for (let i = 0; i < TOTAL_SLOTS; i++) {
    if (i === TARGET_POS) {
      list.push({
        uid: i,
        label: targetLabel,
        icon: topicIcon(targetLabel),
        color: topicColor(targetLabel),
        isTarget: true,
      })
      continue
    }
    const candidate = shuffled[cursor % shuffled.length]!
    cursor += 1
    // Keep neighbors visually distinct from the previous card and the winning card.
    const prevKey = list[i - 1] ? topicKey(list[i - 1].label) : ''
    let chosen = candidate
    if (topicKey(chosen.label) === prevKey) {
      chosen = shuffled[cursor % shuffled.length]!
      cursor += 1
    }
    list.push({
      uid: i,
      label: chosen.label,
      icon: chosen.icon,
      color: chosen.color,
      isTarget: false,
    })
  }
  return list
}

const wheelSlots = ref<WheelSlot[]>([])
const wheelPos = ref(START_POS)
const wheelVelocity = ref(0)
const wheelLocked = ref(false)
/** enter: wheel arrives and settles · spin: cards racing past the pointer · locked: topic chosen */
const phase = ref<'enter' | 'spin' | 'locked'>('enter')
const pointerKick = ref(false)
const pegsHit = ref(0)

let rafId = 0
let kickTimer = 0
let introTimer = 0
let lastTapAt = 0

const stopWheelAnimation = () => {
  if (rafId) {
    cancelAnimationFrame(rafId)
    rafId = 0
  }
  if (kickTimer) {
    window.clearTimeout(kickTimer)
    kickTimer = 0
  }
  if (introTimer) {
    window.clearTimeout(introTimer)
    introTimer = 0
  }
}

/**
 * Normalized C1-ish wheel travel curve in [0..1]:
 * ramps cleanly up to fast cruising speed, holds upbeat rush, then brakes sharply
 * with a slight peg overshoot (+0.16 slot) before snapping into place at u = 1.
 */
const evaluateWheelCurve = (u: number): number => {
  if (u <= 0) return 0
  if (u >= 1) return 1
  if (u < 0.07) {
    const k = u / 0.07
    return 0.055 * k * k
  }
  if (u < 0.56) {
    return 0.055 + ((u - 0.07) / 0.49) * 0.625
  }
  if (u < 0.93) {
    const k = (u - 0.56) / 0.37
    const eased = 1 - Math.pow(1 - k, 2.55)
    return 0.68 + eased * (1 + 0.16 / TOTAL_STEPS - 0.68)
  }
  const k = (u - 0.93) / 0.07
  // Snap cleanly from slight overshoot back to center target.
  const overshoot = 0.16 / TOTAL_STEPS
  const recoil = 1 - Math.pow(1 - k, 2)
  return 1 + overshoot * (1 - recoil)
}

const triggerPegKick = () => {
  pointerKick.value = true
  if (kickTimer) window.clearTimeout(kickTimer)
  kickTimer = window.setTimeout(() => {
    pointerKick.value = false
  }, 75)

  const now = performance.now()
  if (!props.muted && now - lastTapAt >= 52) {
    lastTapAt = now
    try { synthTap(0.095) } catch { /* ignore */ }
  }
}

const startWheel = () => {
  stopWheelAnimation()
  wheelSlots.value = buildWheelSlots(props.targetTopic)
  pegsHit.value = 0

  if (props.frozen) {
    wheelPos.value = TARGET_POS
    wheelVelocity.value = 0
    wheelLocked.value = true
    phase.value = 'locked'
    pointerKick.value = false
    emit('locked')
    return
  }

  wheelPos.value = START_POS
  wheelVelocity.value = 0
  wheelLocked.value = false
  pointerKick.value = false
  phase.value = 'enter'

  // Let the wheel arrive (CSS entrance) before it starts spinning, so the beat reads as
  // "here comes the topic draw" instead of cards already flying when the screen appears.
  introTimer = window.setTimeout(() => {
    introTimer = 0
    if (!props.active) return
    phase.value = 'spin'
    if (!props.muted) {
      try { synthWhoosh(0.2) } catch { /* ignore */ }
    }
    spin()
  }, TOPIC_WHEEL_INTRO_MS)
}

const spin = () => {
  let startedAt = 0
  let lastNow = 0
  let lastPos = START_POS
  let lastPegSlot = Math.round(START_POS)

  const tick = (now: number) => {
    if (!props.active) return
    if (!startedAt) {
      startedAt = now
      lastNow = now
    }
    const elapsed = now - startedAt
    const u = Math.min(1, elapsed / SPIN_MS)
    const nextPos = START_POS + evaluateWheelCurve(u) * TOTAL_STEPS
    const dt = Math.max(8, now - lastNow)
    wheelVelocity.value = Math.min(1, Math.abs(nextPos - lastPos) / (dt * 0.02))
    wheelPos.value = nextPos
    lastPos = nextPos
    lastNow = now

    const nearestSlot = Math.round(nextPos)
    if (nearestSlot !== lastPegSlot) {
      lastPegSlot = nearestSlot
      pegsHit.value += 1
      triggerPegKick()
    }

    if (u < 1) {
      rafId = requestAnimationFrame(tick)
      return
    }

    wheelPos.value = TARGET_POS
    wheelVelocity.value = 0
    wheelLocked.value = true
    phase.value = 'locked'
    pointerKick.value = false
    rafId = 0
    if (!props.muted) {
      try {
        synthChime(0.24)
        synthComicPop(0.11)
      } catch {
        /* ignore */
      }
    }
    emit('locked')
  }

  rafId = requestAnimationFrame(tick)
}

watch(
  () => [props.active, props.spinKey, props.frozen] as const,
  ([active]) => {
    if (active) {
      startWheel()
    } else {
      stopWheelAnimation()
      wheelLocked.value = false
    }
  },
  { immediate: true },
)

onBeforeUnmount(() => {
  stopWheelAnimation()
})

const visibleSlots = computed(() => {
  const pos = wheelPos.value
  const list = wheelSlots.value
  if (!list.length) return []

  const items: {
    slot: WheelSlot
    style: Record<string, string>
    isCenterLock: boolean
    isDimmed: boolean
  }[] = []

  for (let i = 0; i < list.length; i++) {
    const offset = i - pos
    const angleDeg = offset * SLOT_ANGLE_DEG
    if (Math.abs(angleDeg) > EDGE_FADE_END_DEG) continue

    const rad = (angleDeg * Math.PI) / 180
    const xU = WHEEL_RADIUS_U * Math.sin(rad)
    const yU = WHEEL_RADIUS_U * (1 - Math.cos(rad))
    const edgeFade = Math.max(0, Math.min(1,
      1 - (Math.abs(angleDeg) - EDGE_FADE_START_DEG) / (EDGE_FADE_END_DEG - EDGE_FADE_START_DEG)))
    const isWinner = wheelLocked.value && list[i].isTarget
    const isDimmed = wheelLocked.value && !list[i].isTarget
    const liftU = isDimmed ? 2.2 : 0
    const scale = isWinner ? 1.42 : isDimmed ? 0.78 : 1
    const skewDeg = wheelLocked.value ? 0 : -Math.min(5.5, wheelVelocity.value * 5.2)

    items.push({
      slot: list[i],
      isCenterLock: isWinner,
      isDimmed,
      style: {
        '--card-color': list[i].color,
        zIndex: isWinner ? '12' : String(10 - Math.min(9, Math.round(Math.abs(offset)))),
        opacity: isDimmed ? '0' : String(edgeFade),
        transform:
          `translate3d(calc(${xU.toFixed(3)} * var(--u)), calc(${(yU + liftU).toFixed(3)} * var(--u)), 0) `
          + `rotate(${angleDeg.toFixed(3)}deg) skewX(${skewDeg.toFixed(2)}deg) scale(${scale})`,
      },
    })
  }
  return items
})

// Peg pins sit directly between slot cards along the exact same off-screen circle.
const visiblePegs = computed(() => {
  const frac = wheelPos.value - Math.floor(wheelPos.value)
  const pegs: { id: number; style: Record<string, string> }[] = []
  for (let step = -4; step <= 4; step++) {
    const angleDeg = (step + 0.5 - frac) * SLOT_ANGLE_DEG
    if (Math.abs(angleDeg) > EDGE_FADE_END_DEG) continue
    const rad = (angleDeg * Math.PI) / 180
    // Centered on the rim line (.tw-peg is offset by half its size in CSS).
    const xU = RIM_RADIUS_U * Math.sin(rad)
    const yU = RIM_TOP_U + RIM_RADIUS_U * (1 - Math.cos(rad))
    pegs.push({
      id: step,
      style: {
        transform: `translate3d(calc(${xU.toFixed(3)} * var(--u)), calc(${yU.toFixed(3)} * var(--u)), 0) rotate(${angleDeg.toFixed(2)}deg)`,
      },
    })
  }
  return pegs
})

const activeCenterColor = computed(() => {
  const nearest = wheelSlots.value[Math.round(wheelPos.value)]
  return nearest?.color || '#ffe14d'
})
</script>

<template>
  <Transition name="tw-fade">
    <div
      v-if="active"
      class="topic-wheel-overlay"
      :class="[`is-${phase}`, { 'is-locked': wheelLocked }]"
      :style="{ '--spot-color': activeCenterColor }"
    >
      <div class="tw-backdrop" />
      <div class="tw-halftone" />
      <div class="tw-beam tw-beam-a" />
      <div class="tw-beam tw-beam-b" />
      <div class="tw-spotlight" />

      <div class="tw-stage">
        <div class="tw-header">
          <div class="tw-round-pill">
            <span class="tw-star">★</span>
            <span>{{ roundLabel }}</span>
            <span v-if="questionNumber && questionCount" class="tw-round-q">· ВОПРОС {{ questionNumber }}/{{ questionCount }}</span>
            <em v-if="roundTitle">{{ roundTitle }}</em>
          </div>

          <h2 class="tw-headline" :class="{ 'is-locked': wheelLocked }">
            {{ wheelLocked ? 'ТЕМА ВЫБРАНА!' : 'ВЫБИРАЕМ ТЕМУ' }}
          </h2>
        </div>

        <div class="tw-wheel-zone">
          <!-- Off-screen wheel rim peeking smoothly across ±10° -->
          <div class="tw-rim-arc" aria-hidden="true" />

          <!-- Clicker pegs travelling with the hidden giant wheel rim -->
          <div class="tw-pegs-layer" aria-hidden="true">
            <span
              v-for="peg in visiblePegs"
              :key="peg.id"
              class="tw-peg"
              :style="peg.style"
            />
          </div>

          <!-- Top spring-loaded show pointer -->
          <div class="tw-pointer" :class="{ 'is-kicked': pointerKick, 'is-locked': wheelLocked }" aria-hidden="true">
            <div class="tw-pointer-cap" />
            <div class="tw-pointer-tip" />
          </div>

          <!-- Victory glow behind the locked center card -->
          <div v-if="wheelLocked" class="tw-lock-burst" aria-hidden="true">
            <span class="tw-ring" />
            <span class="tw-spark s1">★</span>
            <span class="tw-spark s2">✦</span>
            <span class="tw-spark s3">★</span>
            <span class="tw-spark s4">✦</span>
          </div>

          <!-- Arc track of sweeping topic cards (±10° edge-to-edge) -->
          <div class="tw-cards-track">
            <div
              v-for="item in visibleSlots"
              :key="item.slot.uid"
              class="tw-card"
              :class="{ 'is-winner': item.isCenterLock, 'is-dimmed': item.isDimmed }"
              :style="item.style"
            >
              <span class="tw-card-gloss" />
              <span class="tw-card-badge emo">{{ item.slot.icon }}</span>
              <span class="tw-card-label">{{ item.slot.label }}</span>
            </div>
          </div>
        </div>

        <div class="tw-footer-hint" :class="{ 'is-locked': wheelLocked }">
          {{ wheelLocked ? 'ВОПРОС УЖЕ ЛЕТИТ НА ВАШИ ТЕЛЕФОНЫ!' : 'ТЕМА ВОПРОСА — СЛУЧАЙНО ИЗ БАЗЫ ВЫШКИ' }}
        </div>
      </div>
    </div>
  </Transition>
</template>

<style scoped>
.topic-wheel-overlay {
  --u: min(1vw, 1.778vh);
  position: fixed;
  inset: 0;
  z-index: 40;
  overflow: hidden;
  font-family: 'Montserrat', 'Rubik', 'Inter', system-ui, sans-serif;
  user-select: none;
}

.tw-backdrop {
  position: absolute;
  inset: 0;
  background: radial-gradient(circle at 50% 44%, #1e429f 0%, #0d1f4f 52%, #050b21 100%);
}

.tw-halftone {
  position: absolute;
  inset: 0;
  opacity: 0.14;
  background-image: radial-gradient(rgba(255, 255, 255, 0.7) 1.5px, transparent 1.5px);
  background-size: calc(2.4 * var(--u)) calc(2.4 * var(--u));
}

.tw-beam {
  position: absolute;
  top: -35%;
  width: 36vw;
  height: 170%;
  background: linear-gradient(180deg, rgba(255, 225, 77, 0.16) 0%, rgba(0, 180, 255, 0.04) 65%, transparent 100%);
  transform-origin: 50% 0%;
  filter: blur(12px);
  pointer-events: none;
}

.tw-beam-a {
  left: 14%;
  transform: rotate(-16deg);
  animation: twBeamSweepA 5.5s ease-in-out infinite alternate;
}

.tw-beam-b {
  right: 14%;
  transform: rotate(16deg);
  animation: twBeamSweepB 5.5s ease-in-out infinite alternate;
}

.tw-spotlight {
  position: absolute;
  left: 50%;
  top: 56%;
  width: calc(44 * var(--u));
  height: calc(30 * var(--u));
  transform: translate(-50%, -50%);
  border-radius: 50%;
  background: radial-gradient(circle, var(--spot-color, #ffe14d) 0%, transparent 72%);
  opacity: 0.24;
  filter: blur(28px);
  transition: opacity 0.28s ease, transform 0.35s ease;
  pointer-events: none;
}

.topic-wheel-overlay.is-locked .tw-spotlight {
  opacity: 0.45;
  transform: translate(-50%, -50%) scale(1.22);
}

.tw-stage {
  position: relative;
  z-index: 2;
  width: 100%;
  height: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: calc(4 * var(--u)) 0 calc(4.2 * var(--u));
}

/* Header + wheel sit centered in the free space; the footer hint stays at the bottom.
   Vertical budget at 16:9 (56.25u): 4 + ~9 header + 7.5 pointer room + 25 wheel + ~3 footer + 4.2 ≈ 53u. */
.tw-header {
  margin-top: auto;
  animation: twHeaderDrop 0.55s cubic-bezier(0.22, 1.3, 0.36, 1) 0.08s backwards;
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  gap: calc(1.1 * var(--u));
}

.tw-round-pill {
  display: inline-flex;
  align-items: center;
  gap: calc(0.65 * var(--u));
  padding: calc(0.46 * var(--u)) calc(1.45 * var(--u));
  border-radius: 999px;
  background: #ff3b8d;
  border: calc(0.28 * var(--u)) solid #0c234a;
  box-shadow: 0 calc(0.36 * var(--u)) 0 #0c234a;
  color: #ffffff;
  font-size: calc(1.38 * var(--u));
  font-weight: 900;
  letter-spacing: 0.12em;
  text-transform: uppercase;
  transform: rotate(-1.5deg);
}

.tw-star {
  color: #ffe14d;
  text-shadow: 0 1px 0 #0c234a;
}

.tw-round-q {
  color: rgba(255, 255, 255, 0.86);
  letter-spacing: 0.08em;
}

.tw-round-pill em {
  font-style: normal;
  margin-left: calc(0.25 * var(--u));
  padding: calc(0.16 * var(--u)) calc(0.75 * var(--u));
  border-radius: 999px;
  background: #ffe14d;
  color: #0c234a;
  font-size: calc(1.04 * var(--u));
  letter-spacing: 0.08em;
}

.tw-headline {
  margin: 0;
  font-size: calc(5.2 * var(--u));
  font-weight: 900;
  line-height: 0.98;
  letter-spacing: -0.02em;
  text-transform: uppercase;
  color: #ffffff;
  text-shadow:
    calc(-0.22 * var(--u)) calc(-0.22 * var(--u)) 0 #0c234a,
    calc(0.22 * var(--u)) calc(-0.22 * var(--u)) 0 #0c234a,
    calc(-0.22 * var(--u)) calc(0.22 * var(--u)) 0 #0c234a,
    calc(0.22 * var(--u)) calc(0.22 * var(--u)) 0 #0c234a,
    0 calc(0.45 * var(--u)) 0 #0c234a,
    0 calc(0.78 * var(--u)) 0 #2563eb;
  transition: transform 0.35s cubic-bezier(0.22, 1, 0.36, 1), color 0.25s ease;
}

.tw-headline.is-locked {
  color: #ffe14d;
  transform: scale(1.06);
}

/* ==================== OFF-SCREEN GIANT WHEEL ARC ==================== */
.tw-wheel-zone {
  position: relative;
  width: 100%;
  /* Room above the rim for the pointer, so it never overlaps the headline. */
  margin-top: calc(7.5 * var(--u));
  height: calc(25 * var(--u));
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: visible;
}

/* Top curvature of the off-screen giant rim (radius ≈ 225u) */
.tw-rim-arc {
  position: absolute;
  left: 50%;
  top: calc(-1.5 * var(--u));
  width: calc(456 * var(--u));
  height: calc(456 * var(--u));
  transform: translateX(-50%);
  border-radius: 50%;
  border-top: calc(0.55 * var(--u)) solid rgba(255, 225, 77, 0.45);
  box-shadow: inset 0 calc(0.9 * var(--u)) calc(2.4 * var(--u)) rgba(0, 180, 255, 0.28);
  transition: opacity 0.6s ease;
  pointer-events: none;
  animation: twFadeIn 0.5s ease-out 0.3s backwards;
}

.topic-wheel-overlay.is-locked .tw-rim-arc {
  opacity: 0;
}

.tw-pegs-layer {
  position: absolute;
  left: 50%;
  top: 0;
  width: 0;
  height: 0;
  z-index: 14;
  transition: opacity 0.5s ease;
  animation: twFadeIn 0.5s ease-out 0.3s backwards;
}

.topic-wheel-overlay.is-locked .tw-pegs-layer {
  opacity: 0;
}

.tw-peg {
  position: absolute;
  /* Offset by half the peg so the script's coordinates are its center (on the rim line). */
  left: calc(-0.65 * var(--u));
  top: calc(-0.65 * var(--u));
  width: calc(1.3 * var(--u));
  height: calc(1.3 * var(--u));
  border-radius: 50%;
  background: #ffe14d;
  border: calc(0.22 * var(--u)) solid #0c234a;
  box-shadow: 0 calc(0.2 * var(--u)) 0 #0c234a;
  will-change: transform;
}

.tw-pointer {
  position: absolute;
  left: 50%;
  /* ~5.5u tall; the tip bites just past the rim (top -1.5u). */
  top: calc(-6.2 * var(--u));
  transform: translateX(-50%) rotate(0deg);
  transform-origin: 50% 18%;
  z-index: 20;
  display: flex;
  flex-direction: column;
  align-items: center;
  transition: transform 0.08s ease-out;
  filter: drop-shadow(0 calc(0.55 * var(--u)) 0 #0c234a);
  /* `backwards`, not `both`: a finished fill would pin transform and kill the peg kicks. */
  animation: twPointerDrop 0.5s cubic-bezier(0.22, 1.4, 0.36, 1) 0.3s backwards;
}

.tw-pointer.is-kicked {
  transform: translateX(-50%) rotate(-18deg);
}

.tw-pointer.is-locked {
  animation: twPointerSlam 0.9s cubic-bezier(0.22, 1, 0.36, 1) forwards;
}

.tw-pointer-cap {
  width: calc(3.2 * var(--u));
  height: calc(1.7 * var(--u));
  border-radius: 999px;
  background: #ffe14d;
  border: calc(0.32 * var(--u)) solid #0c234a;
}

.tw-pointer-tip {
  margin-top: calc(-0.35 * var(--u));
  width: 0;
  height: 0;
  border-left: calc(2.1 * var(--u)) solid transparent;
  border-right: calc(2.1 * var(--u)) solid transparent;
  border-top: calc(3.5 * var(--u)) solid #ff3b8d;
  position: relative;
}

.tw-pointer-tip::after {
  content: '';
  position: absolute;
  left: calc(-1.35 * var(--u));
  top: calc(-3.4 * var(--u));
  width: 0;
  height: 0;
  border-left: calc(1.35 * var(--u)) solid transparent;
  border-right: calc(1.35 * var(--u)) solid transparent;
  border-top: calc(2.45 * var(--u)) solid #ffe14d;
}

.tw-cards-track {
  position: relative;
  width: 100%;
  height: calc(16 * var(--u));
  display: flex;
  align-items: center;
  justify-content: center;
  animation: twTrackRise 0.75s cubic-bezier(0.2, 1.25, 0.3, 1) 0.42s backwards;
}

.tw-card {
  position: absolute;
  width: calc(20.6 * var(--u));
  height: calc(14.6 * var(--u));
  border-radius: calc(1.9 * var(--u));
  background: var(--card-color, #2563eb);
  border: calc(0.38 * var(--u)) solid #0c234a;
  box-shadow:
    0 calc(0.65 * var(--u)) 0 #0c234a,
    0 calc(1.5 * var(--u)) calc(2.8 * var(--u)) rgba(3, 8, 26, 0.52);
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: calc(0.65 * var(--u));
  padding: calc(1 * var(--u)) calc(1.2 * var(--u));
  overflow: hidden;
  will-change: transform, opacity;
  transition: box-shadow 0.25s ease;
}

.tw-card.is-dimmed {
  transition: opacity 0.65s cubic-bezier(0.22, 1, 0.36, 1), transform 0.65s cubic-bezier(0.22, 1, 0.36, 1);
  pointer-events: none;
}

.tw-card.is-winner {
  border-color: #ffe14d;
  box-shadow:
    0 0 0 calc(0.35 * var(--u)) #0c234a,
    0 calc(0.85 * var(--u)) 0 #0c234a,
    0 0 calc(5.8 * var(--u)) rgba(255, 225, 77, 0.78);
  transition:
    transform 0.75s cubic-bezier(0.22, 1, 0.36, 1),
    box-shadow 0.45s ease,
    border-color 0.35s ease;
  animation: twWinnerBounce 0.65s cubic-bezier(0.22, 1, 0.36, 1) both;
}

.tw-card-gloss {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  height: 36%;
  background: linear-gradient(180deg, rgba(255, 255, 255, 0.28) 0%, transparent 100%);
  pointer-events: none;
}

.tw-card-badge {
  position: relative;
  z-index: 1;
  width: calc(5.2 * var(--u));
  height: calc(5.2 * var(--u));
  border-radius: 50%;
  background: rgba(255, 255, 255, 0.94);
  border: calc(0.28 * var(--u)) solid #0c234a;
  box-shadow: 0 calc(0.28 * var(--u)) 0 #0c234a;
  display: grid;
  place-items: center;
  font-size: calc(2.75 * var(--u));
  line-height: 1;
}

.tw-card-label {
  position: relative;
  z-index: 1;
  font-size: calc(2.15 * var(--u));
  font-weight: 900;
  line-height: 1.05;
  letter-spacing: 0.02em;
  text-transform: uppercase;
  color: #ffffff;
  text-align: center;
  text-shadow:
    calc(-0.14 * var(--u)) calc(-0.14 * var(--u)) 0 #0c234a,
    calc(0.14 * var(--u)) calc(-0.14 * var(--u)) 0 #0c234a,
    calc(-0.14 * var(--u)) calc(0.14 * var(--u)) 0 #0c234a,
    calc(0.14 * var(--u)) calc(0.14 * var(--u)) 0 #0c234a,
    0 calc(0.26 * var(--u)) 0 #0c234a;
}

/* ==================== LOCK BURST & SPARKLES ==================== */
.tw-lock-burst {
  position: absolute;
  left: 50%;
  top: 44%;
  width: 0;
  height: 0;
  z-index: 11;
  pointer-events: none;
}

.tw-ring {
  position: absolute;
  left: calc(-14 * var(--u));
  top: calc(-10 * var(--u));
  width: calc(28 * var(--u));
  height: calc(20 * var(--u));
  border-radius: calc(3.2 * var(--u));
  border: calc(0.55 * var(--u)) solid #ffe14d;
  animation: twRingExpand 0.7s cubic-bezier(0.16, 1, 0.3, 1) both;
}

.tw-spark {
  position: absolute;
  font-size: calc(3.2 * var(--u));
  font-weight: 900;
  color: #ffe14d;
  text-shadow: 0 calc(0.25 * var(--u)) 0 #0c234a;
}

.tw-spark.s1 { animation: twSpark1 0.85s ease-out both; }
.tw-spark.s2 { animation: twSpark2 0.85s ease-out both; color: #00b4ff; }
.tw-spark.s3 { animation: twSpark3 0.85s ease-out both; color: #ff3b8d; }
.tw-spark.s4 { animation: twSpark4 0.85s ease-out both; }

.tw-footer-hint {
  margin-top: auto;
  animation: twFadeIn 0.5s ease-out 0.75s backwards;
  padding: calc(0.55 * var(--u)) calc(1.6 * var(--u));
  border-radius: 999px;
  background: rgba(12, 35, 74, 0.72);
  border: calc(0.22 * var(--u)) solid rgba(255, 255, 255, 0.25);
  color: rgba(255, 255, 255, 0.86);
  font-size: calc(1.22 * var(--u));
  font-weight: 900;
  letter-spacing: 0.14em;
  text-transform: uppercase;
  transition: all 0.25s ease;
}

.tw-footer-hint.is-locked {
  background: #ffe14d;
  border-color: #0c234a;
  color: #0c234a;
  box-shadow: 0 calc(0.32 * var(--u)) 0 #0c234a;
}

/* ==================== TRANSITIONS & KEYFRAMES ==================== */
/* No fade-in: the overlay is opaque from its first frame (it replaces the fallen results
   screen / round intro), and the content choreographs itself in. Fade out into the question. */
.tw-fade-leave-active {
  transition: opacity 0.45s ease;
}
.tw-fade-leave-to {
  opacity: 0;
}

.tw-backdrop {
  animation: twBackdropIn 0.7s ease-out backwards;
}

@keyframes twBackdropIn {
  from { transform: scale(1.08); filter: brightness(0.55); }
  to { transform: none; filter: none; }
}

@keyframes twHeaderDrop {
  from { opacity: 0; transform: translateY(calc(-5 * var(--u))) scale(0.92); }
  to { opacity: 1; transform: none; }
}

@keyframes twPointerDrop {
  from { opacity: 0; transform: translateX(-50%) translateY(calc(-6 * var(--u))); }
  to { opacity: 1; transform: translateX(-50%); }
}

@keyframes twTrackRise {
  from { opacity: 0; transform: translateY(calc(26 * var(--u))); }
  to { opacity: 1; transform: none; }
}

@keyframes twFadeIn {
  from { opacity: 0; }
  to { opacity: 1; }
}

@keyframes twBeamSweepA {
  from { transform: rotate(-20deg); }
  to { transform: rotate(-9deg); }
}

@keyframes twBeamSweepB {
  from { transform: rotate(20deg); }
  to { transform: rotate(9deg); }
}

@keyframes twPointerSlam {
  0% { transform: translateX(-50%) translateY(calc(-0.8 * var(--u))) scale(1.16); opacity: 1; }
  38% { transform: translateX(-50%) translateY(calc(0.45 * var(--u))) scale(0.95); opacity: 1; }
  58% { transform: translateX(-50%) translateY(0) scale(1); opacity: 1; }
  100% { transform: translateX(-50%) translateY(calc(-1.8 * var(--u))) scale(0.9); opacity: 0; }
}

@keyframes twWinnerBounce {
  0% { filter: brightness(1.5); }
  45% { filter: brightness(1.25); }
  100% { filter: brightness(1); }
}

@keyframes twRingExpand {
  0% { opacity: 1; transform: scale(0.95); }
  100% { opacity: 0; transform: scale(1.85); }
}

@keyframes twSpark1 {
  0% { opacity: 1; transform: translate(calc(-9 * var(--u)), calc(-6 * var(--u))) scale(0.5); }
  100% { opacity: 0; transform: translate(calc(-18 * var(--u)), calc(-14 * var(--u))) scale(1.35) rotate(-25deg); }
}

@keyframes twSpark2 {
  0% { opacity: 1; transform: translate(calc(9 * var(--u)), calc(-6 * var(--u))) scale(0.5); }
  100% { opacity: 0; transform: translate(calc(18 * var(--u)), calc(-13 * var(--u))) scale(1.3) rotate(20deg); }
}

@keyframes twSpark3 {
  0% { opacity: 1; transform: translate(calc(-10 * var(--u)), calc(5 * var(--u))) scale(0.5); }
  100% { opacity: 0; transform: translate(calc(-19 * var(--u)), calc(11 * var(--u))) scale(1.25); }
}

@keyframes twSpark4 {
  0% { opacity: 1; transform: translate(calc(10 * var(--u)), calc(5 * var(--u))) scale(0.5); }
  100% { opacity: 0; transform: translate(calc(19 * var(--u)), calc(10 * var(--u))) scale(1.3); }
}
</style>


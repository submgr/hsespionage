<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import {
  playSfxSample,
  synthChime,
  synthComicPop,
  synthRelayClick,
  synthSpotlightOn,
  synthTap,
  synthWhoosh,
} from '~/utils/soundSynthesizer'
import { TOPIC_WHEEL_LABELS, topicColor, topicIcon, topicKey } from '~/utils/topicColors'
import {
  TOPIC_WHEEL_ARRIVE_MS,
  TOPIC_WHEEL_LIGHT_CUES_MS,
  TOPIC_WHEEL_OUTRO_MS,
  TOPIC_WHEEL_SPIN_MS,
  TOPIC_WHEEL_STAGE_MS,
  TOPIC_WHEEL_TOTAL_MS,
} from '~/utils/topicWheel'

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
/**
 * stage: dark studio, spotlights slam on one by one · enter: the wheel rises out of the floor
 * already turning, slams into place, ticks to a stop · spin: cards racing past the pointer ·
 * locked: topic chosen · outro: the winning card flies into the camera (then iris-out).
 */
const phase = ref<'stage' | 'enter' | 'spin' | 'locked' | 'outro'>('stage')
/** True for a moment when the risen wheel slams into place (shake, sparks, fog puff). */
const impact = ref(false)
/**
 * Lighting level: 0 dark · 1 left beam · 2 right beam (both slam on with a sound) ·
 * 3 full studio — the center spot just glows up with the wheel, no separate hit.
 */
const lightsOn = ref(0)
const FULL_LIGHTS = TOPIC_WHEEL_LIGHT_CUES_MS.length + 1

// Entrance: the wheel rides up out of the floor (stage-lift) already turning — cards whip past
// along the arc from the right (the way it spins) — and slams into place at RISE_MS. It keeps
// turning, ticks down peg by peg, and seats with a mechanical clunk before the real spin.
const RISE_MS = 700
const IMPACT_SHOW_MS = 650
const ROLL_SLOTS = 20
const ROLL_DELAY_MS = 0
const ROLL_MS = 2200
// The wheel gets the screen to itself for a beat: title, letters and hint arrive 1.5 s after the landing.
const TEXT_AT_MS = RISE_MS + 1500
const stageStyle = { '--tw-text-at': `${TEXT_AT_MS}ms` }

// Non-breaking space keeps the word gap when each letter is its own inline-block.
const HEADLINE_CHARS = Array.from('ВЫБИРАЕМ\u00a0ТЕМУ')

// Spark streaks thrown off the rim on impact: three emitters (pointer + both sides), fanned up.
const SPARKS = Array.from({ length: 21 }, (_, i) => {
  const emitter = i % 3 // 0 center · 1 left · 2 right
  const fan = emitter === 0 ? 150 : 90
  const tilt = emitter === 1 ? -25 : emitter === 2 ? 25 : 0
  return {
    id: i,
    style: {
      left: `calc(${emitter === 1 ? -30 : emitter === 2 ? 30 : 0} * var(--u))`,
      top: `calc(${emitter === 0 ? -1.5 : 0.5} * var(--u))`,
      '--ang': `${(tilt + (Math.random() - 0.5) * fan).toFixed(1)}deg`,
      '--dist': (6 + Math.random() * 9).toFixed(2),
      '--delay': `${Math.round(Math.random() * 70)}ms`,
    } as Record<string, string>,
  }
})
const pointerKick = ref(false)
const pegsHit = ref(0)

let rafId = 0
let kickTimer = 0
let introTimer = 0
let lastTapAt = 0
let stageTimers: number[] = []
let impactTimer = 0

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
  stageTimers.forEach((id) => window.clearTimeout(id))
  stageTimers = []
  if (impactTimer) {
    window.clearTimeout(impactTimer)
    impactTimer = 0
  }
  impact.value = false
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
    lightsOn.value = FULL_LIGHTS
    phase.value = 'locked'
    pointerKick.value = false
    emit('locked')
    return
  }

  // Off the arc to the right: nothing visible until the roll-in brings the cards round.
  wheelPos.value = START_POS - ROLL_SLOTS
  wheelVelocity.value = 0
  wheelLocked.value = false
  pointerKick.value = false
  lightsOn.value = 0
  phase.value = 'stage'

  // Cinematic opener: the studio sits dark, then each side spotlight slams on — "PUM… PUM" —
  // and only then does the wheel arrive (header/pointer entrances play when .tw-stage mounts).
  TOPIC_WHEEL_LIGHT_CUES_MS.forEach((atMs, index) => {
    stageTimers.push(window.setTimeout(() => {
      if (!props.active) return
      lightsOn.value = index + 1
      if (!props.muted) {
        const weight = index / Math.max(1, TOPIC_WHEEL_LIGHT_CUES_MS.length - 1)
        try { synthSpotlightOn(0.42 + weight * 0.14, weight) } catch { /* ignore */ }
      }
    }, atMs))
  })
  stageTimers.push(window.setTimeout(() => {
    if (!props.active) return
    lightsOn.value = FULL_LIGHTS
    phase.value = 'enter'
    if (!props.muted) playSfxSample('wheel_rise', 0.5, () => synthWhoosh(0.24))
  }, TOPIC_WHEEL_STAGE_MS))
  stageTimers.push(window.setTimeout(() => {
    if (!props.active) return
    rollIn()
  }, TOPIC_WHEEL_STAGE_MS + ROLL_DELAY_MS))
  stageTimers.push(window.setTimeout(() => {
    if (!props.active) return
    impact.value = true
    if (!props.muted) playSfxSample('stage_impact', 0.62, () => synthSpotlightOn(0.6, 1))
    impactTimer = window.setTimeout(() => {
      impactTimer = 0
      impact.value = false
    }, IMPACT_SHOW_MS)
  }, TOPIC_WHEEL_STAGE_MS + RISE_MS))

  // Outro: fly into the winning card; the overlay's leave transition then irises open.
  stageTimers.push(window.setTimeout(() => {
    if (!props.active || !wheelLocked.value) return
    phase.value = 'outro'
  }, TOPIC_WHEEL_TOTAL_MS - TOPIC_WHEEL_OUTRO_MS))
  stageTimers.push(window.setTimeout(() => {
    if (!props.active || props.muted || phase.value !== 'outro') return
    playSfxSample('zoom_through', 0.5, () => synthWhoosh(0.3))
  }, TOPIC_WHEEL_TOTAL_MS - TOPIC_WHEEL_OUTRO_MS + 380))

  // Let the wheel arrive before it starts spinning, so the beat reads as
  // "here comes the topic draw" instead of cards already flying when it appears.
  introTimer = window.setTimeout(() => {
    introTimer = 0
    if (!props.active) return
    phase.value = 'spin'
    if (!props.muted) {
      try { synthWhoosh(0.2) } catch { /* ignore */ }
    }
    spin()
  }, TOPIC_WHEEL_STAGE_MS + TOPIC_WHEEL_ARRIVE_MS)
}

/** Ease-out with a small overshoot (~0.2 slot, short of the next peg) so the wheel visibly seats. */
const rollCurve = (u: number) => {
  const c1 = 0.6
  const c3 = c1 + 1
  return 1 + c3 * Math.pow(u - 1, 3) + c1 * Math.pow(u - 1, 2)
}

const rollIn = () => {
  if (rafId) cancelAnimationFrame(rafId)
  const from = START_POS - ROLL_SLOTS
  let startedAt = 0
  let lastNow = 0
  let lastPos = from
  let lastPegSlot = Math.round(from)

  const tick = (now: number) => {
    if (!props.active) return
    if (!startedAt) {
      startedAt = now
      lastNow = now
    }
    const u = Math.min(1, (now - startedAt) / ROLL_MS)
    const nextPos = from + rollCurve(u) * ROLL_SLOTS
    const dt = Math.max(8, now - lastNow)
    wheelVelocity.value = Math.min(1, Math.abs(nextPos - lastPos) / (dt * 0.02))
    wheelPos.value = nextPos
    lastPos = nextPos
    lastNow = now

    const nearestSlot = Math.round(nextPos)
    if (nearestSlot !== lastPegSlot) {
      lastPegSlot = nearestSlot
      triggerPegKick()
    }

    if (u < 1) {
      rafId = requestAnimationFrame(tick)
      return
    }
    wheelPos.value = START_POS
    wheelVelocity.value = 0
    rafId = 0
    if (!props.muted) {
      try { synthRelayClick(0.24) } catch { /* ignore */ }
    }
  }
  rafId = requestAnimationFrame(tick)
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
      // Leaving from the outro: the iris opens onto the question — give it its pop, and keep
      // the zoomed card as it is (resetting the lock would shrink it back mid-transition).
      const leavingFromOutro = phase.value === 'outro'
      if (leavingFromOutro && !props.muted) playSfxSample('iris_pop', 0.42, () => synthComicPop(0.2))
      stopWheelAnimation()
      if (!leavingFromOutro) wheelLocked.value = false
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
    const flyIn = isWinner && phase.value === 'outro'
    const blurPx = wheelLocked.value ? 0 : Math.min(3.2, wheelVelocity.value * 3)

    items.push({
      slot: list[i],
      isCenterLock: isWinner,
      isDimmed,
      style: {
        '--card-color': list[i].color,
        zIndex: isWinner ? '12' : String(10 - Math.min(9, Math.round(Math.abs(offset)))),
        opacity: isDimmed ? '0' : String(edgeFade),
        // Fly-in: lift toward screen center and blow up past the frame (accelerating).
        transform: flyIn
          ? `translate3d(0, calc(-14 * var(--u)), 0) rotate(0deg) scale(19)`
          : `translate3d(calc(${xU.toFixed(3)} * var(--u)), calc(${(yU + liftU).toFixed(3)} * var(--u)), 0) `
            + `rotate(${angleDeg.toFixed(3)}deg) skewX(${skewDeg.toFixed(2)}deg) scale(${scale})`,
        ...(flyIn ? { transition: `transform ${TOPIC_WHEEL_OUTRO_MS}ms cubic-bezier(0.7, 0, 0.84, 0)` } : {}),
        ...(blurPx > 0.15 ? { filter: `blur(${blurPx.toFixed(2)}px)` } : {}),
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
      :class="[`is-${phase}`, `lights-${lightsOn}`, { 'is-locked': wheelLocked, 'is-impact': impact }]"
      :style="{ '--spot-color': activeCenterColor }"
    >
      <div class="tw-backdrop" />
      <div class="tw-halftone" />
      <div class="tw-beam tw-beam-a" :class="{ 'is-on': lightsOn >= 1 }" />
      <div class="tw-beam tw-beam-b" :class="{ 'is-on': lightsOn >= 2 }" />
      <div class="tw-spotlight" :class="{ 'is-on': lightsOn >= FULL_LIGHTS }" />
      <!-- Lamp-strike flashes: a hot burst at each side beam's source as it slams on -->
      <div class="tw-strike tw-strike-a" :class="{ 'is-on': lightsOn >= 1 }" aria-hidden="true" />
      <div class="tw-strike tw-strike-b" :class="{ 'is-on': lightsOn >= 2 }" aria-hidden="true" />
      <!-- Floor haze the beams cut through; puffs out when the wheel lands -->
      <div class="tw-fog" aria-hidden="true">
        <span class="tw-fog-layer l1" />
        <span class="tw-fog-layer l2" />
      </div>
      <div class="tw-vignette" aria-hidden="true" />
      <div class="tw-impact-flash" aria-hidden="true" />

      <div v-if="phase !== 'stage'" class="tw-stage" :style="stageStyle">
        <div class="tw-header">
          <div class="tw-round-pill">
            <span class="tw-star">★</span>
            <span>{{ roundLabel }}</span>
            <span v-if="questionNumber && questionCount" class="tw-round-q">· ВОПРОС {{ questionNumber }}/{{ questionCount }}</span>
            <em v-if="roundTitle">{{ roundTitle }}</em>
          </div>

          <h2 class="tw-headline" :class="{ 'is-locked': wheelLocked }">
            <template v-if="wheelLocked">ТЕМА ВЫБРАНА!</template>
            <!-- Letters stamp in one by one right after the wheel lands -->
            <template v-else>
              <span
                v-for="(ch, i) in HEADLINE_CHARS"
                :key="i"
                class="tw-letter"
                :style="{ '--i': i }"
              >{{ ch }}</span>
            </template>
          </h2>
        </div>

        <div class="tw-wheel-zone">
          <!-- Off-screen wheel rim peeking smoothly across ±10° -->
          <div class="tw-rim-arc" aria-hidden="true" />

          <!-- Sparks thrown off the rim as the wheel slams into place -->
          <div v-if="impact" class="tw-sparks" aria-hidden="true">
            <span v-for="spark in SPARKS" :key="spark.id" class="tw-spark-streak" :style="spark.style" />
          </div>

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
  /* Drops in TEXT_AT_MS after .tw-stage mounts (1.5 s after the wheel lands). */
  animation: twHeaderDrop 0.5s cubic-bezier(0.22, 1.3, 0.36, 1) calc(var(--tw-text-at) - 0.04s) backwards;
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
  color: #ff3b8d;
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
  animation: twPointerDrop 0.38s cubic-bezier(0.3, 1.5, 0.4, 1) 0.7s backwards;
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
  /* No rise: the cards arrive by rolling in along the arc (rollIn). */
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
  animation: twFadeIn 0.5s ease-out calc(var(--tw-text-at) + 0.55s) backwards;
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
/* Leave = cartoon iris-out: a hole opens in the middle of the (card-coloured) screen and
   grows until the question video underneath fills the frame. */
@property --tw-iris {
  syntax: '<length>';
  inherits: false;
  initial-value: 0px;
}
.tw-fade-leave-active {
  --tw-iris: 0px;
  -webkit-mask-image: radial-gradient(circle at 50% 46%, transparent var(--tw-iris), #000 calc(var(--tw-iris) + 2px));
  mask-image: radial-gradient(circle at 50% 46%, transparent var(--tw-iris), #000 calc(var(--tw-iris) + 2px));
  transition: --tw-iris 0.62s cubic-bezier(0.55, 0, 0.25, 1);
}
.tw-fade-leave-to {
  --tw-iris: 80vmax;
}
/* Leaving any other way (no outro: debug, cancelled flow) just fades. */
.topic-wheel-overlay:not(.is-outro).tw-fade-leave-active {
  -webkit-mask-image: none;
  mask-image: none;
  transition: opacity 0.45s ease;
}
.topic-wheel-overlay:not(.is-outro).tw-fade-leave-to {
  opacity: 0;
}

.tw-backdrop {
  /* Slow camera push-in across the whole opener (brightness is driven by the lights below). */
  animation: twBackdropIn 3.6s cubic-bezier(0.22, 1, 0.36, 1) backwards;
}

/* ==================== CINEMATIC OPENER (spotlights) ==================== */
/* Dark studio → each lamp slams on with a flicker and a hot strike at its source.
   The studio brightens step by step; the wheel mounts once all three are on. */
.tw-backdrop,
.tw-halftone {
  transition: filter 0.22s ease-out, opacity 0.22s ease-out;
}
.topic-wheel-overlay.is-stage .tw-backdrop,
.topic-wheel-overlay.is-enter .tw-backdrop {
  transition: filter 0.7s ease-out;
}
.topic-wheel-overlay.lights-0 .tw-backdrop { filter: brightness(0.2) saturate(0.7); }
.topic-wheel-overlay.lights-1 .tw-backdrop { filter: brightness(0.42) saturate(0.85); }
.topic-wheel-overlay.lights-2 .tw-backdrop { filter: brightness(0.66); }
.topic-wheel-overlay.lights-0 .tw-halftone { opacity: 0.03; }
.topic-wheel-overlay.lights-1 .tw-halftone { opacity: 0.07; }
.topic-wheel-overlay.lights-2 .tw-halftone { opacity: 0.1; }

.tw-beam {
  opacity: 0;
}
.tw-beam.is-on {
  opacity: 1;
}
.tw-beam-a.is-on {
  animation:
    twBeamSweepA 5.5s ease-in-out infinite alternate,
    twLampOn 0.6s linear both;
}
.tw-beam-b.is-on {
  animation:
    twBeamSweepB 5.5s ease-in-out infinite alternate,
    twLampOn 0.6s linear both;
}

.tw-spotlight {
  opacity: 0;
}
.tw-spotlight.is-on {
  /* No hit of its own: the center glow simply comes up with the wheel. */
  opacity: 0.24;
  transition: opacity 0.9s ease-out, transform 0.35s ease;
}

.tw-strike {
  position: absolute;
  z-index: 1;
  width: calc(46 * var(--u));
  height: calc(46 * var(--u));
  border-radius: 50%;
  transform: translate(-50%, -50%);
  background: radial-gradient(circle, rgba(255, 252, 230, 0.95) 0%, rgba(255, 225, 77, 0.45) 22%, transparent 62%);
  mix-blend-mode: screen;
  opacity: 0;
  pointer-events: none;
}
.tw-strike-a { left: 26%; top: -4%; }
.tw-strike-b { left: 74%; top: -4%; }
.tw-strike.is-on {
  animation: twStrike 0.75s cubic-bezier(0.16, 1, 0.3, 1) both;
}

.tw-vignette {
  position: absolute;
  inset: 0;
  z-index: 1;
  pointer-events: none;
  background: radial-gradient(ellipse at 50% 52%, transparent 38%, rgba(0, 0, 0, 0.78) 100%);
  opacity: 0.35;
  transition: opacity 0.35s ease-out;
}
.topic-wheel-overlay.lights-0 .tw-vignette { opacity: 1; }
.topic-wheel-overlay.lights-1 .tw-vignette { opacity: 0.85; }
.topic-wheel-overlay.lights-2 .tw-vignette { opacity: 0.62; }

/* Lamp ignition: hard strike, a couple of electrical stutters, then steady. */
@keyframes twLampOn {
  0% { opacity: 0; filter: blur(12px) brightness(1); }
  6% { opacity: 1; filter: blur(9px) brightness(2.6); }
  14% { opacity: 0.3; filter: blur(12px) brightness(1.4); }
  24% { opacity: 1; filter: blur(10px) brightness(2); }
  34% { opacity: 0.72; filter: blur(12px) brightness(1.3); }
  100% { opacity: 1; filter: blur(12px) brightness(1); }
}

@keyframes twStrike {
  0% { opacity: 0; transform: translate(-50%, -50%) scale(0.55); }
  8% { opacity: 1; transform: translate(-50%, -50%) scale(1); }
  100% { opacity: 0; transform: translate(-50%, -50%) scale(1.35); }
}

@media (prefers-reduced-motion: reduce) {
  .tw-beam.is-on,
  .tw-strike.is-on {
    animation: none;
  }
}

@keyframes twBackdropIn {
  from { transform: scale(1.1); }
  to { transform: none; }
}

@keyframes twHeaderDrop {
  from { opacity: 0; transform: translateY(calc(-5 * var(--u))) scale(0.92); }
  to { opacity: 1; transform: none; }
}

@keyframes twPointerDrop {
  from { opacity: 0; transform: translateX(-50%) translateY(calc(-6 * var(--u))); }
  to { opacity: 1; transform: translateX(-50%); }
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

/* ==================== WHEEL ENTRANCE: STAGE-LIFT + LANDING ==================== */
/* Camera starts pushed in on the dark stage and dollies out as the wheel arrives. */
.tw-stage {
  animation: twDollyOut 1.7s cubic-bezier(0.22, 1, 0.36, 1) backwards;
}

/* The whole wheel (rim, pegs, pointer room, cards) rides up out of the floor, accelerating,
   and stops dead at RISE_MS — the impact sells the landing. */
.tw-wheel-zone {
  animation: twWheelRise 0.7s cubic-bezier(0.5, 0, 0.92, 0.55) backwards;
}

.topic-wheel-overlay.is-impact {
  animation: twShake 0.5s linear;
}

.topic-wheel-overlay.is-impact .tw-rim-arc {
  animation: twRimFlash 0.65s ease-out;
}

.tw-impact-flash {
  position: absolute;
  inset: 0;
  z-index: 3;
  pointer-events: none;
  background: radial-gradient(ellipse at 50% 62%, rgba(255, 246, 210, 0.55) 0%, transparent 60%);
  opacity: 0;
}
.topic-wheel-overlay.is-impact .tw-impact-flash {
  animation: twImpactFlash 0.45s ease-out;
}

.tw-sparks {
  position: absolute;
  left: 50%;
  top: 0;
  width: 0;
  height: 0;
  z-index: 16;
  pointer-events: none;
}
.tw-spark-streak {
  position: absolute;
  width: calc(0.32 * var(--u));
  height: calc(2.1 * var(--u));
  margin-left: calc(-0.16 * var(--u));
  border-radius: 999px;
  background: linear-gradient(180deg, #fffbe6 0%, #ffe14d 45%, rgba(255, 120, 40, 0) 100%);
  box-shadow: 0 0 calc(0.8 * var(--u)) rgba(255, 210, 80, 0.9);
  transform-origin: 50% 100%;
  opacity: 0;
  animation: twSparkFly 0.6s cubic-bezier(0.2, 0.8, 0.4, 1) var(--delay) both;
}

/* Floor haze — visible in the beams while the studio is dark, puffs out on the landing. */
.tw-fog {
  position: absolute;
  left: -10%;
  right: -10%;
  bottom: -6%;
  height: 46%;
  z-index: 1;
  pointer-events: none;
  opacity: 0.5;
  transition: opacity 0.8s ease;
}
.topic-wheel-overlay.is-stage .tw-fog { opacity: 0.85; }
.topic-wheel-overlay.is-outro .tw-fog { opacity: 0; }
.tw-fog-layer {
  position: absolute;
  inset: 0;
  background:
    radial-gradient(ellipse 38% 55% at 28% 78%, rgba(170, 195, 255, 0.22) 0%, transparent 70%),
    radial-gradient(ellipse 42% 60% at 72% 82%, rgba(170, 195, 255, 0.2) 0%, transparent 70%),
    radial-gradient(ellipse 60% 45% at 50% 100%, rgba(200, 215, 255, 0.18) 0%, transparent 72%);
  filter: blur(18px);
}
.tw-fog-layer.l1 { animation: twFogDrift 9s ease-in-out infinite alternate; }
.tw-fog-layer.l2 {
  transform: scaleX(-1);
  opacity: 0.7;
  animation: twFogDrift 12s ease-in-out -4s infinite alternate-reverse;
}
.topic-wheel-overlay.is-impact .tw-fog {
  animation: twFogPuff 1s cubic-bezier(0.16, 1, 0.3, 1);
}

/* "ВЫБИРАЕМ ТЕМУ" — letters stamp down one after another with the header. */
.tw-letter {
  display: inline-block;
  animation: twLetterStamp 0.34s cubic-bezier(0.3, 1.6, 0.5, 1) calc(var(--tw-text-at) + 0.04s + var(--i) * 0.035s) backwards;
}

/* ==================== OUTRO: FLY INTO THE WINNING CARD ==================== */
.topic-wheel-overlay.is-outro .tw-header {
  transition: translate 0.55s cubic-bezier(0.6, 0, 0.8, 0.2), opacity 0.4s ease;
  translate: 0 calc(-26 * var(--u));
  opacity: 0;
}
.topic-wheel-overlay.is-outro .tw-footer-hint {
  transition: translate 0.55s cubic-bezier(0.6, 0, 0.8, 0.2), opacity 0.4s ease;
  translate: 0 calc(14 * var(--u));
  opacity: 0;
}
.topic-wheel-overlay.is-outro .tw-lock-burst,
.topic-wheel-overlay.is-outro .tw-pointer,
.topic-wheel-overlay.is-outro .tw-pegs-layer {
  transition: opacity 0.25s ease;
  opacity: 0;
}
.topic-wheel-overlay.is-outro .tw-card.is-winner .tw-card-badge,
.topic-wheel-overlay.is-outro .tw-card.is-winner .tw-card-label {
  transition: opacity 0.22s ease;
  opacity: 0;
}
.topic-wheel-overlay.is-outro .tw-backdrop {
  transition: scale 0.85s cubic-bezier(0.7, 0, 0.84, 0);
  scale: 1.45;
}
.topic-wheel-overlay.is-outro .tw-beam {
  transition: opacity 0.5s ease;
  opacity: 0;
}

@keyframes twDollyOut {
  from { scale: 1.16; }
  to { scale: 1; }
}

@keyframes twWheelRise {
  from { translate: 0 calc(42 * var(--u)); }
  to { translate: 0 0; }
}

@keyframes twShake {
  0% { translate: 0 0; }
  8% { translate: calc(-0.5 * var(--u)) calc(0.9 * var(--u)); }
  18% { translate: calc(0.55 * var(--u)) calc(-0.6 * var(--u)); }
  30% { translate: calc(-0.4 * var(--u)) calc(0.45 * var(--u)); }
  44% { translate: calc(0.28 * var(--u)) calc(-0.25 * var(--u)); }
  60% { translate: calc(-0.14 * var(--u)) calc(0.12 * var(--u)); }
  80% { translate: calc(0.06 * var(--u)) 0; }
  100% { translate: 0 0; }
}

@keyframes twRimFlash {
  0% { border-top-color: #fffbe6; filter: drop-shadow(0 0 calc(2.2 * var(--u)) #ffe14d); }
  100% { border-top-color: rgba(255, 225, 77, 0.45); filter: none; }
}

@keyframes twImpactFlash {
  0% { opacity: 1; }
  100% { opacity: 0; }
}

@keyframes twSparkFly {
  0% { opacity: 1; transform: rotate(var(--ang)) translateY(0) scaleY(0.4); }
  25% { opacity: 1; transform: rotate(var(--ang)) translateY(calc(var(--dist) * -0.45 * var(--u))) scaleY(1.2); }
  100% { opacity: 0; transform: rotate(var(--ang)) translateY(calc(var(--dist) * -1 * var(--u))) scaleY(0.3); }
}

@keyframes twFogDrift {
  from { translate: -4% 0; }
  to { translate: 4% -2%; }
}

@keyframes twFogPuff {
  0% { opacity: 0.5; scale: 1; }
  25% { opacity: 1; scale: 1.12 1.3; }
  100% { opacity: 0.5; scale: 1; }
}

@keyframes twLetterStamp {
  from { opacity: 0; transform: scale(2.6) rotate(-8deg); }
  to { opacity: 1; transform: none; }
}

@media (prefers-reduced-motion: reduce) {
  .topic-wheel-overlay.is-impact,
  .tw-stage,
  .tw-spark-streak {
    animation: none;
  }
}
</style>


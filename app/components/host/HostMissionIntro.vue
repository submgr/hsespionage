<script setup lang="ts">
import { playSfxSample, synthPointsPop, synthWhoosh } from '~/utils/soundSynthesizer'
import type { Mission, MissionStage } from '~/utils/missions'
import type { RoundIntroFact, RoundTheme } from '~/utils/roundIntro'

/**
 * Host intro for rounds 2–3 (missions). Everything is drawn in code; an optional painted
 * backdrop (room only) sits underneath when its file exists.
 *
 *   dossier («Двойной агент»): a desk lamp flickers on over two dossiers; the lamp swings between
 *     them, a second pair stacks behind, a «ДВОЙНОЙ АГЕНТ» stamp lands on one.
 *   vault («Шифр сейфа»): the Archive's vault door; the dials spin to the code, a golden key goes
 *     in, the tumblers lock one by one and light leaks round the door.
 *
 * Both `stage` (build-up: dark → lit → props → title) and `beat` (null = title, n = rule n) are
 * driven from the page on the round music's hits (utils/missions.ts). Effects here are kept light:
 * the music carries the moments, the SFX only mark them.
 */
const props = defineProps<{
  mission: Mission
  theme: RoundTheme
  roundName: string
  facts: RoundIntroFact[]
  stage: MissionStage
  beat: number | null
  /** Round 2: Ворона on a rope, cued on the music by the page: descends centre stage, then moves aside. */
  crowRope?: 'off' | 'center' | 'side'
  muted: boolean
}>()

const fact = computed(() => (props.beat === null ? null : props.facts[props.beat] ?? null))
const docked = computed(() => props.beat !== null)
const reached = (n: number) => props.beat !== null && props.beat >= n
const STAGE_ORDER: MissionStage[] = ['dark', 'lit', 'props', 'title']
const stageAtLeast = (s: MissionStage) => STAGE_ORDER.indexOf(props.stage) >= STAGE_ORDER.indexOf(s)

// Painted backdrop: only shown once it has actually loaded.
const backdropState = ref<'loading' | 'ok' | 'missing'>('loading')
watch(() => props.mission.backdrop, () => { backdropState.value = 'loading' })

// Painted vault room (public/images/missions/r3-vault.jpg): the safe in it gets the coded dials,
// wheel and key on its blank door, the camera pushes in for the rules, and lightning flashes
// through the glass roof.
const photoVault = computed(() => props.mission.kind === 'vault' && backdropState.value === 'ok')

type Flash = { id: number; x: number; strong: boolean; path: string; branch: string }
const flashes = ref<Flash[]>([])
let flashId = 0
const boltPath = (x0: number) => {
  let x = x0
  let d = `M ${x.toFixed(1)} -1`
  const pts: [number, number][] = []
  for (let y = 1.5; y <= 13; y += 1.6 + Math.random() * 1.2) {
    x += (Math.random() - 0.5) * 5
    pts.push([x, y])
    d += ` L ${x.toFixed(1)} ${y.toFixed(1)}`
  }
  const [bx, by] = pts[Math.min(1, pts.length - 1)] ?? [x0, 3]
  const dir = Math.random() < 0.5 ? -1 : 1
  const branch = `M ${bx.toFixed(1)} ${by.toFixed(1)} L ${(bx + dir * 3).toFixed(1)} ${(by + 2.4).toFixed(1)} L ${(bx + dir * 4.5).toFixed(1)} ${(by + 5).toFixed(1)}`
  return { d, branch }
}
const lightning = (strong: boolean) => {
  if (!photoVault.value) return
  const id = ++flashId
  const x = 12 + Math.random() * 76
  const { d, branch } = boltPath(x)
  flashes.value = [...flashes.value, { id, x, strong, path: d, branch }]
  later(950, () => { flashes.value = flashes.value.filter(f => f.id !== id) })
}
const reducedMotion = () => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
// Between the hits: an occasional distant flash (no bolt once the camera has pushed in past the roof).
const scheduleStorm = () => {
  later(5500 + Math.random() * 5000, () => {
    if (stageAtLeast('lit') && !reducedMotion()) lightning(!docked.value && Math.random() < 0.6)
    scheduleStorm()
  })
}
onMounted(scheduleStorm)

// Ворона on a rope (dossier round): the descent plays once, then the swing loops. Both clips are
// keyed (transparent) and framed identically, so the loop takes over on the descent's last frame;
// the descent stays up until the loop is actually playing, so there's never an empty frame.
const ropeIn = ref<HTMLVideoElement | null>(null)
const ropeLoop = ref<HTMLVideoElement | null>(null)
const ropePhase = ref<'off' | 'in' | 'loop'>('off')
watch(() => props.crowRope, (cue) => {
  if (!cue || cue === 'off' || ropePhase.value !== 'off') return
  const v = ropeIn.value
  if (!v) return
  ropePhase.value = 'in'
  v.currentTime = 0
  void v.play().catch(() => { ropePhase.value = 'off' })
})
const onRopeInEnded = () => {
  const loop = ropeLoop.value
  if (!loop) return
  loop.currentTime = 0
  void loop.play().catch(() => {})
}
const onRopeLoopPlaying = () => { ropePhase.value = 'loop' }

// ── Sound cues ───────────────────────────────────────────────────────────
let timers: number[] = []
const later = (ms: number, fn: () => void) => {
  timers.push(window.setTimeout(fn, ms))
}
const clearTimers = () => {
  timers.forEach((id) => window.clearTimeout(id))
  timers = []
}
const sfx = (key: Parameters<typeof playSfxSample>[0], volume: number, fallback?: () => void) => {
  if (!props.muted) playSfxSample(key, volume, fallback)
}

const playStage = (stage: MissionStage) => {
  if (stage === 'lit') sfx('lamp_click', 0.3)
  if (stage === 'props') {
    if (props.mission.kind === 'dossier') {
      sfx('dossier_slide', 0.28, () => synthWhoosh(0.12))
      later(120, () => sfx('dossier_slide', 0.24, () => synthWhoosh(0.1)))
    } else {
      sfx('tumbler_lock', 0.22)
    }
  }
}

const playBeat = (beat: number) => {
  if (props.mission.kind === 'dossier') {
    if (beat === 0) later(300, () => sfx('whoosh', 0.16, () => synthWhoosh(0.1)))
    if (beat === 1) {
      later(250, () => sfx('dossier_slide', 0.24))
      later(480, () => sfx('dossier_slide', 0.2))
    }
    if (beat === 2) {
      later(350, () => sfx('stamp_thud', 0.45))
      later(900, () => { if (!props.muted) synthPointsPop('perfect', 0.04) })
    }
  } else {
    if (beat === 0) {
      // Three dials, each a burst of ticks that ends where it lands.
      for (let d = 0; d < 3; d += 1) {
        for (let k = 0; k < 4; k += 1) later(250 + d * 380 + k * 70, () => sfx('dial_tick', 0.16))
      }
    }
    if (beat === 1) {
      later(200, () => sfx('whoosh', 0.16, () => synthWhoosh(0.1)))
      later(750, () => sfx('tumbler_lock', 0.26))
    }
    if (beat === 2) {
      for (let d = 0; d < 3; d += 1) later(300 + d * 520, () => sfx('tumbler_lock', 0.3))
      later(2000, () => { if (!props.muted) synthPointsPop('perfect', 0.04) })
    }
  }
}

watch(() => props.stage, (stage) => {
  playStage(stage)
  // The build-up hits light the room: lightning reveals it, then the title gets a double strike.
  if (stage === 'lit' || stage === 'props') lightning(true)
  if (stage === 'title') {
    lightning(true)
    later(260, () => lightning(false))
  }
})
watch(() => props.beat, (beat) => {
  if (beat !== null) playBeat(beat)
})
onBeforeUnmount(clearTimers)

const DIAL_LABELS = ['БОЛЬШЕ', 'СРЕДНЕ', 'МЕНЬШЕ'] as const
</script>

<template>
  <div
    class="mi"
    :class="[`is-${mission.kind}`, `stage-${stage}`, { 'is-docked': docked, 'has-photo': backdropState === 'ok' }]"
    :style="{ '--accent': theme.accentColor, '--glow': theme.glowColor }"
  >
    <div class="mi-frame">
      <!-- Backdrop: coded room, optional painted room on top of it -->
      <div class="mi-backdrop" aria-hidden="true" />
      <!-- The "set": painted room + props move together (camera push-in for the rules). -->
      <div class="mi-set" :class="{ 'is-photo': photoVault }">
      <div class="mi-set-lit">
      <img
        v-if="backdropState !== 'missing'"
        :src="mission.backdrop"
        alt=""
        class="mi-backdrop-img"
        :class="{ 'is-ready': backdropState === 'ok' }"
        @load="backdropState = 'ok'"
        @error="backdropState = 'missing'"
      >
      <div class="mi-vignette" aria-hidden="true" />

      <!-- ── DOSSIER: lamp, desk, two folders ───────────────────────────── -->
      <template v-if="mission.kind === 'dossier'">
        <div
          class="mi-lamp"
          :class="{ 'is-searching': beat === 0, 'is-on-b': beat === 2 }"
          aria-hidden="true"
        >
          <div class="mi-lamp-cord" />
          <div v-if="stageAtLeast('lit')" class="mi-lamp-cone" />
          <div class="mi-lamp-shade" />
          <div v-if="stageAtLeast('lit')" class="mi-lamp-bulb" />
        </div>

        <div v-if="stageAtLeast('props')" class="mi-folders" aria-hidden="true">
          <!-- Investigation-board string between the two suspects' pins (frame units, 100×56.25). -->
          <svg class="mi-string" viewBox="0 0 100 56.25" preserveAspectRatio="none">
            <path d="M 32.4 24.3 Q 46.5 29.8 60.6 24.3" />
          </svg>
          <div
            v-for="side in ['a', 'b']"
            :key="side"
            class="mi-folder-slot"
            :class="`is-${side}`"
          >
            <div class="mi-folder is-ghost" :class="{ 'is-shown': reached(1) }" />
            <span class="mi-pin" />
            <div class="mi-folder">
              <div class="mi-folder-tab">ДОСЬЕ</div>
              <div class="mi-folder-photo">
                <span class="mi-suspect" />
                <span class="mi-suspect-q" :class="{ 'is-pulse': beat === 0 }">?</span>
              </div>
              <div class="mi-folder-letter">{{ side === 'a' ? 'А' : 'Б' }}</div>
              <div class="mi-folder-lines"><i /><i /><i /></div>
              <div class="mi-folder-secret">СЕКРЕТНО</div>
              <div v-if="side === 'b' && reached(2)" class="mi-agent-stamp">ДВОЙНОЙ<br>АГЕНТ</div>
            </div>
            <div v-if="reached(1)" class="mi-pair-chip">ПАРА {{ side === 'a' ? '1' : '2' }}</div>
            <div v-if="side === 'b' && reached(2)" class="mi-points">+1000</div>
          </div>
        </div>

        <!-- Ворона drops in on a rope (descent once → swing loop). Safari gets HEVC-with-alpha,
             everyone else VP9-with-alpha (video/quicktime is skipped by Chrome/Firefox). -->
        <!-- Cold open: the room sits in heavy shadow until the lamp comes on. -->
        <div class="mi-shroud" aria-hidden="true" />

        <div class="mi-rope-crow" :class="[`is-${ropePhase}`, { 'is-center': crowRope === 'center' }]" aria-hidden="true">
          <video
            ref="ropeIn"
            class="mi-rope-video is-in"
            muted
            playsinline
            preload="auto"
            @ended="onRopeInEnded"
          >
            <source src="/video/crow-rope-in.mov" type='video/quicktime; codecs="hvc1"'>
            <source src="/video/crow-rope-in.webm" type="video/webm">
          </video>
          <video
            ref="ropeLoop"
            class="mi-rope-video is-loop"
            muted
            playsinline
            loop
            preload="auto"
            @playing="onRopeLoopPlaying"
          >
            <source src="/video/crow-rope-loop.mov" type='video/quicktime; codecs="hvc1"'>
            <source src="/video/crow-rope-loop.webm" type="video/webm">
          </video>
        </div>
      </template>

      <!-- ── VAULT: door, dials, key, tumblers ──────────────────────────── -->
      <template v-else>
        <div class="mi-vault" :class="{ 'is-lit': true, 'is-armed': reached(2) }" aria-hidden="true">
          <div class="mi-vault-glow" />
          <div class="mi-vault-rim">
            <span v-for="i in 16" :key="i" class="mi-bolt" :style="{ '--a': `${i * 22.5}deg` }" />
          </div>
          <div class="mi-vault-face">
            <div class="mi-dials">
              <div
                v-for="(label, i) in DIAL_LABELS"
                :key="i"
                class="mi-dial"
                :class="{ 'is-set': reached(0), 'is-locked': reached(2) }"
                :style="{ '--i': i }"
              >
                <div class="mi-dial-led" />
                <div class="mi-dial-body">
                  <div class="mi-dial-knob">
                    <div class="mi-dial-ticks" />
                    <div class="mi-dial-pointer" />
                  </div>
                  <div class="mi-dial-num">{{ i + 1 }}</div>
                </div>
                <div class="mi-dial-label">{{ label }}</div>
              </div>
            </div>
            <div class="mi-wheel">
              <span v-for="i in 3" :key="i" class="mi-spoke" :style="{ '--r': `${i * 60}deg` }" />
              <span class="mi-hub" />
            </div>
            <div class="mi-keyhole">
              <div v-if="reached(1)" class="mi-key">
                <span class="mi-key-bow" />
                <span class="mi-key-shaft" />
              </div>
            </div>
          </div>
          <div v-if="reached(1)" class="mi-chip-one">1 ВОПРОС</div>
          <div v-if="reached(2)" class="mi-points is-vault">+3000</div>
        </div>
      </template>
      </div>

      <!-- Storm over the glass roof (painted vault room only): flashes land on the music's hits. -->
      <div v-if="photoVault" class="mi-storm" aria-hidden="true">
        <div v-for="f in flashes" :key="f.id" class="mi-flash" :class="{ 'is-strong': f.strong }" :style="{ '--fx': `${f.x}%` }">
          <div class="mi-flash-sky" />
          <svg v-if="f.strong" class="mi-bolt-svg" viewBox="0 0 100 14" preserveAspectRatio="none">
            <path :d="f.path" />
            <path :d="f.branch" class="is-branch" />
          </svg>
          <div class="mi-flash-wash" />
        </div>
      </div>
      </div>

      <!-- ── HEADER: centre on the title beat, docks up for the rules ───── -->
      <div v-if="stageAtLeast('title')" class="mi-header-slot" :class="{ 'is-docked': docked }">
        <header class="mi-header">
          <div class="mi-stamp">{{ theme.numberLabel }} · {{ theme.subtitle }}</div>
          <h1 class="mi-title">{{ roundName }}</h1>
        </header>
      </div>

      <!-- ── RULE CARD (lower third) ───────────────────────────────────── -->
      <Transition name="mi-beat" mode="out-in">
        <div v-if="fact" :key="beat ?? -1" class="mi-beat">
          <div class="mi-beat-top">
            <span class="mi-beat-tag">{{ fact.tag }}</span>
            <span class="mi-beat-badge">{{ fact.badge }}</span>
          </div>
          <p class="mi-beat-headline">{{ fact.headline }}</p>
        </div>
      </Transition>
    </div>
  </div>
</template>

<style scoped>
.mi {
  position: fixed;
  inset: 0;
  z-index: 50;
  display: flex;
  align-items: center;
  justify-content: center;
  background: #05070d;
  overflow: hidden;
  user-select: none;
  font-family: 'Rubik', 'Montserrat', 'Arial Black', system-ui, sans-serif;
}

.mi-frame {
  /* 1u = 1/100 of a 16:9 stage that fits the screen */
  --u: min(1vw, calc(1vh * 16 / 9));
  --navy: #0c234a;
  position: relative;
  width: calc(100 * var(--u));
  height: calc(56.25 * var(--u));
}

/* ── Backdrop ─────────────────────────────────────────────────────────── */
.mi-backdrop,
.mi-backdrop-img,
.mi-vignette {
  position: absolute;
  inset: calc(-12 * var(--u)) calc(-30 * var(--u));
}

.is-dossier .mi-backdrop {
  background:
    radial-gradient(ellipse 60% 55% at 50% 38%, #3a2a1c 0%, #1c140e 55%, #0b0806 100%),
    #0b0806;
}

.is-vault .mi-backdrop {
  background:
    radial-gradient(ellipse 55% 60% at 50% 45%, #24303f 0%, #121a24 55%, #070a0f 100%),
    #070a0f;
}

.mi-backdrop-img {
  width: calc(100% );
  height: calc(100%);
  object-fit: cover;
  opacity: 0;
  filter: brightness(0.55) saturate(0.9);
  transition: opacity 600ms ease;
}

.mi-backdrop-img.is-ready {
  opacity: 1;
}

.mi-vignette {
  background: radial-gradient(ellipse 70% 70% at 50% 45%, transparent 40%, rgba(0, 0, 0, 0.75) 100%);
  pointer-events: none;
}

/* ── Dossier: desk ────────────────────────────────────────────────────── */

/* ── Dossier: lamp (pivot at the top; the cone turns with it) ─────────── */
.mi-lamp {
  position: absolute;
  left: 50%;
  top: calc(-2 * var(--u));
  width: 0;
  height: 0;
  transform-origin: 0 0;
  animation: mi-lamp-idle 4.6s ease-in-out infinite;
  z-index: 3;
}

.mi-lamp.is-searching {
  animation: mi-lamp-search 2.6s ease-in-out infinite;
}

.mi-lamp.is-on-b {
  animation: none;
  transform: rotate(-21deg);
  transition: transform 700ms cubic-bezier(0.34, 1.4, 0.64, 1);
}

@keyframes mi-lamp-idle {
  0%, 100% { transform: rotate(-2.2deg); }
  50% { transform: rotate(2.2deg); }
}

@keyframes mi-lamp-search {
  0%, 100% { transform: rotate(21deg); }
  50% { transform: rotate(-21deg); }
}

.mi-lamp-cord {
  position: absolute;
  left: calc(-0.12 * var(--u));
  top: 0;
  width: calc(0.24 * var(--u));
  height: calc(10 * var(--u));
  background: #111;
}

.mi-lamp-shade {
  position: absolute;
  left: calc(-5 * var(--u));
  top: calc(9.6 * var(--u));
  width: calc(10 * var(--u));
  height: calc(4.6 * var(--u));
  background: linear-gradient(90deg, #0f3d2b, #1f6b4c 40%, #0f3d2b);
  clip-path: polygon(30% 0, 70% 0, 100% 100%, 0 100%);
  box-shadow: inset 0 calc(-0.3 * var(--u)) 0 rgba(255, 255, 255, 0.15);
}

.mi-lamp-bulb {
  position: absolute;
  left: calc(-2.2 * var(--u));
  top: calc(13.6 * var(--u));
  width: calc(4.4 * var(--u));
  height: calc(1.4 * var(--u));
  border-radius: 50%;
  background: #fff4d6;
  box-shadow: 0 0 calc(3 * var(--u)) calc(1 * var(--u)) rgba(255, 214, 140, 0.8);
  animation: mi-flicker 1.1s steps(1) both;
}

.mi-lamp-cone {
  position: absolute;
  left: calc(-32 * var(--u));
  top: calc(14 * var(--u));
  width: calc(64 * var(--u));
  height: calc(36 * var(--u));
  background: linear-gradient(180deg, rgba(255, 222, 160, 0.42) 0%, rgba(255, 210, 140, 0.16) 70%, rgba(255, 210, 140, 0) 100%);
  clip-path: polygon(42% 0, 58% 0, 100% 100%, 0 100%);
  filter: blur(calc(0.6 * var(--u)));
  mix-blend-mode: screen;
  animation: mi-flicker 1.1s steps(1) both;
}

@keyframes mi-flicker {
  0% { opacity: 0; }
  12% { opacity: 1; }
  20% { opacity: 0.15; }
  30% { opacity: 1; }
  38% { opacity: 0.4; }
  48%, 100% { opacity: 1; }
}

/* ── Dossier: folders ─────────────────────────────────────────────────── */
.mi-folders {
  position: absolute;
  inset: 0;
  z-index: 2;
  filter: brightness(0.55);
  transition: filter 800ms ease;
}

.is-docked .mi-folders {
  filter: none;
}

.mi-folder-slot {
  position: absolute;
  top: calc(24 * var(--u));
  width: calc(23 * var(--u));
  height: calc(15 * var(--u));
}

/* No desk: the dossiers are pinned to the wall like an investigation board, left of centre,
   so Ворона has the right edge to herself. */
.mi-folder-slot.is-a {
  left: calc(21 * var(--u));
  animation: mi-slide-a 520ms cubic-bezier(0.2, 0.9, 0.3, 1.15) both;
}

.mi-folder-slot.is-b {
  left: calc(49 * var(--u));
  animation: mi-slide-b 520ms cubic-bezier(0.2, 0.9, 0.3, 1.15) 0.12s both;
}

/* Thrown in from the side, slapped onto the wall (overshoot), then they hang still. */
@keyframes mi-slide-a {
  0% { transform: translate(calc(-55 * var(--u)), calc(-6 * var(--u))) rotate(-24deg) scale(1.1); }
  70% { transform: translate(0, 0) rotate(-2deg) scale(0.97); }
  100% { transform: translate(0, 0) rotate(-4deg) scale(1); }
}

@keyframes mi-slide-b {
  0% { transform: translate(calc(55 * var(--u)), calc(-6 * var(--u))) rotate(24deg) scale(1.1); }
  70% { transform: translate(0, 0) rotate(1.5deg) scale(0.97); }
  100% { transform: translate(0, 0) rotate(3.5deg) scale(1); }
}

/* Red pushpin at the top of each dossier, pressed in after the slap. */
.mi-pin {
  position: absolute;
  left: 50%;
  top: calc(-0.6 * var(--u));
  z-index: 3;
  width: calc(1.6 * var(--u));
  height: calc(1.6 * var(--u));
  margin-left: calc(-0.8 * var(--u));
  border-radius: 50%;
  background: radial-gradient(circle at 35% 30%, #ff8a8a 0%, #e11d48 45%, #8f0f2e 100%);
  box-shadow: 0 calc(0.35 * var(--u)) calc(0.5 * var(--u)) rgba(0, 0, 0, 0.55);
  animation: mi-pin-in 260ms cubic-bezier(0.2, 0.9, 0.3, 1.6) 0.5s both;
}
.mi-folder-slot.is-b .mi-pin { animation-delay: 0.62s; }
@keyframes mi-pin-in {
  from { transform: translateY(calc(-3 * var(--u))) scale(1.8); opacity: 0; }
  to { transform: none; opacity: 1; }
}

/* The string draws itself from pin А to pin Б once both are in. */
.mi-string {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  z-index: 3;
  overflow: visible;
  pointer-events: none;
}
.mi-string path {
  fill: none;
  stroke: #e11d48;
  stroke-width: 0.28;
  stroke-linecap: round;
  stroke-dasharray: 40;
  stroke-dashoffset: 40;
  filter: drop-shadow(0 0.3px 0.3px rgba(0, 0, 0, 0.6));
  animation: mi-string-draw 600ms ease-out 0.85s forwards;
}
@keyframes mi-string-draw {
  to { stroke-dashoffset: 0; }
}

.mi-folder {
  position: absolute;
  inset: 0;
  border-radius: calc(0.5 * var(--u));
  background: linear-gradient(160deg, #f1d08c 0%, #e2b866 60%, #cf9f4b 100%);
  box-shadow:
    0 calc(0.5 * var(--u)) 0 #8c6528,
    0 calc(1.6 * var(--u)) calc(2.4 * var(--u)) rgba(0, 0, 0, 0.55);
}

.mi-folder.is-ghost {
  transform: translate(calc(1.6 * var(--u)), calc(-1.4 * var(--u))) rotate(3deg);
  filter: brightness(0.7);
  opacity: 0;
  transition: opacity 300ms ease, transform 450ms cubic-bezier(0.2, 0.9, 0.3, 1.2);
}

.mi-folder.is-ghost.is-shown {
  opacity: 1;
}

.mi-folder-tab {
  position: absolute;
  left: calc(1.2 * var(--u));
  top: calc(-1.6 * var(--u));
  padding: calc(0.25 * var(--u)) calc(1.2 * var(--u));
  border-radius: calc(0.4 * var(--u)) calc(0.4 * var(--u)) 0 0;
  background: #e2b866;
  color: #6b4a17;
  font-size: calc(0.95 * var(--u));
  font-weight: 900;
  letter-spacing: 0.14em;
}

.mi-folder-photo {
  position: absolute;
  left: calc(1.4 * var(--u));
  top: calc(1.6 * var(--u));
  width: calc(7.4 * var(--u));
  height: calc(9 * var(--u));
  border: calc(0.3 * var(--u)) solid #fff;
  background: #c9cfd8;
  box-shadow: 0 calc(0.2 * var(--u)) calc(0.6 * var(--u)) rgba(0, 0, 0, 0.3);
  overflow: hidden;
  transform: rotate(-2deg);
}

.mi-suspect {
  position: absolute;
  left: 50%;
  bottom: calc(-1 * var(--u));
  width: calc(6 * var(--u));
  height: calc(5.4 * var(--u));
  transform: translateX(-50%);
  border-radius: 50% 50% 0 0;
  background: #2b3544;
}

.mi-suspect::before {
  content: '';
  position: absolute;
  left: 50%;
  top: calc(-3.4 * var(--u));
  width: calc(3.4 * var(--u));
  height: calc(3.4 * var(--u));
  transform: translateX(-50%);
  border-radius: 50%;
  background: #2b3544;
}

.mi-suspect-q {
  position: absolute;
  left: 50%;
  top: calc(1.6 * var(--u));
  transform: translateX(-50%);
  color: #fff;
  font-size: calc(3 * var(--u));
  font-weight: 900;
  line-height: 1;
}

.mi-suspect-q.is-pulse {
  animation: mi-q-pulse 0.9s ease-in-out infinite;
}

@keyframes mi-q-pulse {
  0%, 100% { transform: translateX(-50%) scale(1); }
  50% { transform: translateX(-50%) scale(1.25); color: var(--accent); }
}

.mi-folder-letter {
  position: absolute;
  right: calc(1.4 * var(--u));
  top: calc(1.2 * var(--u));
  display: grid;
  place-items: center;
  width: calc(5.6 * var(--u));
  height: calc(5.6 * var(--u));
  border: calc(0.35 * var(--u)) solid var(--navy);
  border-radius: 50%;
  background: #fff;
  color: var(--navy);
  font-size: calc(3.2 * var(--u));
  font-weight: 900;
}

.mi-folder-lines {
  position: absolute;
  left: calc(10.2 * var(--u));
  right: calc(1.6 * var(--u));
  top: calc(8 * var(--u));
  display: grid;
  gap: calc(0.7 * var(--u));
}

.mi-folder-lines i {
  display: block;
  height: calc(0.45 * var(--u));
  border-radius: 999px;
  background: rgba(107, 74, 23, 0.35);
}

.mi-folder-lines i:nth-child(2) { width: 80%; }
.mi-folder-lines i:nth-child(3) { width: 60%; }

.mi-folder-secret {
  position: absolute;
  left: calc(10.2 * var(--u));
  bottom: calc(1.1 * var(--u));
  padding: calc(0.15 * var(--u)) calc(0.7 * var(--u));
  border: calc(0.25 * var(--u)) solid #c0392b;
  color: #c0392b;
  font-size: calc(1 * var(--u));
  font-weight: 900;
  letter-spacing: 0.12em;
  transform: rotate(-4deg);
  opacity: 0.85;
}

.mi-agent-stamp {
  position: absolute;
  left: 50%;
  top: 50%;
  padding: calc(0.5 * var(--u)) calc(1.2 * var(--u));
  border: calc(0.5 * var(--u)) solid #e11d48;
  border-radius: calc(0.6 * var(--u));
  color: #e11d48;
  background: rgba(255, 255, 255, 0.55);
  font-size: calc(2.2 * var(--u));
  font-weight: 900;
  line-height: 1;
  letter-spacing: 0.06em;
  text-align: center;
  transform: translate(-50%, -50%) rotate(-12deg);
  animation: mi-stamp 300ms cubic-bezier(0.2, 0.9, 0.3, 1.25) 0.05s both;
}

@keyframes mi-stamp {
  from { opacity: 0; transform: translate(-50%, -50%) rotate(-24deg) scale(2.6); }
  to { opacity: 1; transform: translate(-50%, -50%) rotate(-12deg) scale(1); }
}

.mi-pair-chip {
  position: absolute;
  left: 50%;
  top: calc(-4.2 * var(--u));
  transform: translateX(-50%);
  padding: calc(0.3 * var(--u)) calc(1.1 * var(--u));
  border-radius: 999px;
  border: calc(0.25 * var(--u)) solid var(--navy);
  background: var(--accent);
  color: var(--navy);
  font-size: calc(1.1 * var(--u));
  font-weight: 900;
  letter-spacing: 0.12em;
  white-space: nowrap;
  animation: mi-pop 380ms cubic-bezier(0.2, 0.9, 0.3, 1.4) both;
}

.mi-points {
  position: absolute;
  right: calc(-4 * var(--u));
  top: calc(-3.4 * var(--u));
  color: #fde047;
  font-size: calc(3.4 * var(--u));
  font-weight: 900;
  -webkit-text-stroke: calc(0.25 * var(--u)) var(--navy);
  paint-order: stroke fill;
  animation: mi-points 900ms cubic-bezier(0.2, 0.9, 0.3, 1.3) 0.9s both;
  z-index: 4;
}

.mi-points.is-vault {
  right: calc(-6 * var(--u));
  top: calc(2 * var(--u));
  animation-delay: 2s;
}

@keyframes mi-points {
  from { opacity: 0; transform: translateY(calc(2 * var(--u))) scale(0.4); }
  to { opacity: 1; transform: translateY(0) scale(1); }
}

@keyframes mi-pop {
  from { opacity: 0; transform: translateX(-50%) scale(0.4); }
  to { opacity: 1; transform: translateX(-50%) scale(1); }
}

/* ── Vault ────────────────────────────────────────────────────────────── */
.mi-vault {
  position: absolute;
  left: calc(33 * var(--u));
  top: calc(11 * var(--u));
  width: calc(34 * var(--u));
  height: calc(34 * var(--u));
  z-index: 2;
  filter: brightness(0.06);
  transition: filter 500ms ease, transform 700ms cubic-bezier(0.2, 0.9, 0.3, 1.3);
}

.stage-lit .mi-vault { filter: brightness(0.22); }
.stage-props .mi-vault { filter: brightness(0.5); transform: scale(1.03); }
.stage-title .mi-vault { filter: brightness(0.4); }

.is-docked .mi-vault {
  filter: brightness(1);
}

.mi-vault-glow {
  position: absolute;
  inset: calc(-1.5 * var(--u));
  border-radius: 50%;
  background: radial-gradient(circle, rgba(255, 236, 170, 0.9) 60%, rgba(255, 200, 80, 0) 72%);
  opacity: 0;
  transition: opacity 900ms ease 1.6s;
}

.mi-vault.is-armed .mi-vault-glow {
  opacity: 1;
  animation: mi-glow 1.6s ease-in-out 2.5s infinite;
}

@keyframes mi-glow {
  0%, 100% { filter: blur(calc(0.6 * var(--u))); }
  50% { filter: blur(calc(1.4 * var(--u))); }
}

.mi-vault-rim {
  position: absolute;
  inset: 0;
  border-radius: 50%;
  background:
    radial-gradient(circle at 35% 30%, #c4ccd8 0%, #7d8797 40%, #3c4452 100%);
  box-shadow:
    inset 0 0 0 calc(0.4 * var(--u)) #2a303b,
    0 calc(1.2 * var(--u)) calc(3 * var(--u)) rgba(0, 0, 0, 0.7);
}

.mi-bolt {
  position: absolute;
  left: 50%;
  top: 50%;
  width: calc(1.6 * var(--u));
  height: calc(1.6 * var(--u));
  margin: calc(-0.8 * var(--u));
  border-radius: 50%;
  background: radial-gradient(circle at 35% 30%, #eef1f6, #6b7484 70%);
  transform: rotate(var(--a)) translateY(calc(-15.6 * var(--u)));
}

.mi-vault-face {
  position: absolute;
  inset: calc(3.2 * var(--u));
  border-radius: 50%;
  background: radial-gradient(circle at 40% 30%, #9aa3b2 0%, #5b6474 55%, #353c48 100%);
  box-shadow: inset 0 0 calc(1.4 * var(--u)) rgba(0, 0, 0, 0.6);
}

.mi-dials {
  position: absolute;
  left: 50%;
  top: calc(4.6 * var(--u));
  display: flex;
  gap: calc(1.6 * var(--u));
  transform: translateX(-50%);
}

.mi-dial {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: calc(0.5 * var(--u));
}

.mi-dial-led {
  width: calc(1 * var(--u));
  height: calc(1 * var(--u));
  border-radius: 50%;
  background: #7f1d1d;
  box-shadow: 0 0 calc(0.6 * var(--u)) rgba(239, 68, 68, 0.9);
  transition: background 200ms ease, box-shadow 200ms ease;
}

.mi-dial.is-locked .mi-dial-led {
  background: #22c55e;
  box-shadow: 0 0 calc(1 * var(--u)) rgba(34, 197, 94, 1);
  transition-delay: calc(0.3s + var(--i) * 0.52s);
}

.mi-dial-body {
  position: relative;
}

.mi-dial-knob {
  position: relative;
  width: calc(6.4 * var(--u));
  height: calc(6.4 * var(--u));
  border-radius: 50%;
  background: radial-gradient(circle at 40% 30%, #2b3240, #11151c 80%);
  box-shadow:
    0 0 0 calc(0.35 * var(--u)) #c9a14a,
    0 calc(0.4 * var(--u)) calc(1 * var(--u)) rgba(0, 0, 0, 0.6);
}

.mi-dial-ticks {
  position: absolute;
  inset: calc(0.35 * var(--u));
  border-radius: 50%;
  background: repeating-conic-gradient(rgba(255, 255, 255, 0.75) 0 2deg, transparent 2deg 15deg);
  -webkit-mask: radial-gradient(circle, transparent 62%, #000 64%);
  mask: radial-gradient(circle, transparent 62%, #000 64%);
}

.mi-dial-pointer {
  position: absolute;
  left: 50%;
  top: calc(0.6 * var(--u));
  width: calc(0.5 * var(--u));
  height: calc(2.4 * var(--u));
  margin-left: calc(-0.25 * var(--u));
  border-radius: 999px;
  background: var(--accent);
  transform-origin: 50% calc(2.6 * var(--u));
}

.mi-dial.is-set .mi-dial-knob {
  animation: mi-dial-spin 900ms cubic-bezier(0.2, 0.8, 0.25, 1) both;
  animation-delay: calc(0.25s + var(--i) * 0.38s);
}

@keyframes mi-dial-spin {
  from { transform: rotate(0deg); }
  to { transform: rotate(calc(540deg + var(--i) * 120deg)); }
}

.mi-dial-num {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  color: #fff;
  font-size: calc(2 * var(--u));
  font-weight: 900;
}

.mi-dial-label {
  min-width: calc(6.4 * var(--u));
  padding: calc(0.2 * var(--u)) calc(0.6 * var(--u));
  border-radius: calc(0.4 * var(--u));
  background: #0b0f16;
  color: #9aa3b2;
  font-size: calc(0.95 * var(--u));
  font-weight: 900;
  letter-spacing: 0.1em;
  text-align: center;
  opacity: 0.4;
  transition: opacity 250ms ease, color 250ms ease;
}

.mi-dial.is-set .mi-dial-label {
  opacity: 1;
  color: var(--accent);
  transition-delay: calc(1.1s + var(--i) * 0.38s);
}

.mi-wheel {
  position: absolute;
  left: 50%;
  top: 71%;
  width: calc(7 * var(--u));
  height: calc(7 * var(--u));
  margin: calc(-3.5 * var(--u));
  transition: transform 900ms cubic-bezier(0.34, 1.3, 0.64, 1) 1.9s;
}

.mi-vault.is-armed .mi-wheel {
  transform: rotate(90deg);
}

.mi-spoke {
  position: absolute;
  left: 50%;
  top: 50%;
  width: calc(7 * var(--u));
  height: calc(0.8 * var(--u));
  margin: calc(-0.4 * var(--u)) 0 0 calc(-3.5 * var(--u));
  border-radius: 999px;
  background: linear-gradient(180deg, #e4e8ee, #8a93a2);
  box-shadow: 0 calc(0.2 * var(--u)) calc(0.4 * var(--u)) rgba(0, 0, 0, 0.5);
  transform: rotate(var(--r));
}

.mi-hub {
  position: absolute;
  left: 50%;
  top: 50%;
  width: calc(3 * var(--u));
  height: calc(3 * var(--u));
  margin: calc(-1.5 * var(--u));
  border-radius: 50%;
  background: radial-gradient(circle at 35% 30%, #f1f3f7, #7d8797);
}

.mi-keyhole {
  position: absolute;
  left: 74%;
  bottom: calc(6.4 * var(--u));
  width: calc(1.4 * var(--u));
  height: calc(2.4 * var(--u));
  margin-left: calc(-0.7 * var(--u));
  border-radius: calc(0.7 * var(--u)) calc(0.7 * var(--u)) calc(0.2 * var(--u)) calc(0.2 * var(--u));
  background: #05070b;
}

.mi-key {
  position: absolute;
  left: 50%;
  bottom: calc(0.6 * var(--u));
  width: 0;
  height: 0;
  animation: mi-key-in 700ms cubic-bezier(0.2, 0.9, 0.3, 1.1) 0.15s both;
}

@keyframes mi-key-in {
  0% { transform: translateY(calc(16 * var(--u))) rotate(-40deg); opacity: 0; }
  70% { transform: translateY(0) rotate(0deg); opacity: 1; }
  85% { transform: translateY(0) rotate(0deg); }
  100% { transform: translateY(0) rotate(-90deg); }
}

.mi-key-shaft {
  position: absolute;
  left: calc(-0.35 * var(--u));
  top: calc(-0.4 * var(--u));
  width: calc(0.7 * var(--u));
  height: calc(4 * var(--u));
  background: linear-gradient(90deg, #b8862b, #ffd36b, #b8862b);
}

.mi-key-bow {
  position: absolute;
  left: calc(-1.6 * var(--u));
  top: calc(3.4 * var(--u));
  width: calc(3.2 * var(--u));
  height: calc(3.2 * var(--u));
  border-radius: 50%;
  border: calc(0.8 * var(--u)) solid #e9b949;
  box-shadow: 0 0 calc(1.4 * var(--u)) rgba(255, 211, 107, 0.8);
}

.mi-chip-one {
  position: absolute;
  left: calc(-11 * var(--u));
  top: calc(14 * var(--u));
  padding: calc(0.5 * var(--u)) calc(1.4 * var(--u));
  border-radius: 999px;
  border: calc(0.3 * var(--u)) solid var(--navy);
  background: #fde047;
  color: var(--navy);
  font-size: calc(1.5 * var(--u));
  font-weight: 900;
  letter-spacing: 0.1em;
  white-space: nowrap;
  transform: rotate(-6deg);
  animation: mi-chip 420ms cubic-bezier(0.2, 0.9, 0.3, 1.4) 0.75s both;
}

@keyframes mi-chip {
  from { opacity: 0; transform: rotate(-6deg) scale(0.3); }
  to { opacity: 1; transform: rotate(-6deg) scale(1); }
}

/* ── Header ───────────────────────────────────────────────────────────── */
.mi-header-slot {
  position: absolute;
  left: 0;
  right: 0;
  top: calc(19 * var(--u));
  display: flex;
  justify-content: center;
  z-index: 5;
  transition: top 800ms cubic-bezier(0.65, 0, 0.35, 1), transform 800ms cubic-bezier(0.65, 0, 0.35, 1);
}

.mi-header-slot.is-docked {
  top: calc(1.6 * var(--u));
  transform: scale(0.62);
  transform-origin: 50% 0;
}

.mi-header {
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  animation: mi-header-slam 0.7s cubic-bezier(0.22, 1, 0.36, 1) both;
}

@keyframes mi-header-slam {
  0% { opacity: 0; transform: scale(2.2); }
  55% { opacity: 1; transform: scale(0.94); }
  100% { opacity: 1; transform: scale(1); }
}

.mi-stamp {
  display: inline-flex;
  padding: calc(0.46 * var(--u)) calc(1.5 * var(--u));
  border-radius: 999px;
  background: #ff3b8d;
  border: calc(0.28 * var(--u)) solid var(--navy);
  box-shadow: 0 calc(0.36 * var(--u)) 0 var(--navy);
  color: #fff;
  font-size: calc(1.42 * var(--u));
  font-weight: 900;
  letter-spacing: 0.14em;
  transform: rotate(-2deg);
}

.mi-title {
  margin: calc(0.6 * var(--u)) 0 0;
  font-size: calc(7 * var(--u));
  font-weight: 900;
  line-height: 0.96;
  letter-spacing: -0.02em;
  text-transform: uppercase;
  color: var(--accent);
  -webkit-text-stroke: calc(0.42 * var(--u)) var(--navy);
  paint-order: stroke fill;
  text-shadow: 0 calc(0.55 * var(--u)) 0 var(--navy), 0 0 calc(4 * var(--u)) var(--glow);
}

/* ── Rule card ────────────────────────────────────────────────────────── */
.mi-beat {
  position: absolute;
  left: 50%;
  bottom: calc(2.4 * var(--u));
  width: calc(58 * var(--u));
  padding: calc(1.5 * var(--u)) calc(2.6 * var(--u)) calc(1.7 * var(--u));
  transform: translateX(-50%);
  background: #fff;
  color: var(--navy);
  clip-path: polygon(3% 0, 98% 4%, 100% 20%, 100% 88%, 97% 100%, 2% 100%, 0 82%, 0 12%);
  filter: drop-shadow(0 calc(0.8 * var(--u)) calc(1.6 * var(--u)) rgba(0, 0, 0, 0.5));
  z-index: 6;
}

.mi-beat-top {
  display: flex;
  align-items: center;
  gap: calc(0.8 * var(--u));
}

.mi-beat-tag {
  padding: calc(0.2 * var(--u)) calc(0.9 * var(--u));
  border-radius: 999px;
  background: var(--accent);
  color: var(--navy);
  font-size: calc(1.05 * var(--u));
  font-weight: 900;
  letter-spacing: 0.14em;
}

.mi-beat-badge {
  color: var(--navy);
  opacity: 0.6;
  font-size: calc(1.05 * var(--u));
  font-weight: 900;
  letter-spacing: 0.14em;
}

.mi-beat-headline {
  margin: calc(0.6 * var(--u)) 0 0;
  font-size: calc(2.45 * var(--u));
  font-weight: 900;
  line-height: 1.12;
  letter-spacing: -0.01em;
}

.mi-beat-enter-active {
  transition: transform 450ms cubic-bezier(0.2, 0.9, 0.3, 1.25), opacity 250ms ease;
}

.mi-beat-leave-active {
  transition: transform 220ms ease-in, opacity 200ms ease-in;
}

.mi-beat-enter-from {
  opacity: 0;
  transform: translateX(-50%) translateY(calc(5 * var(--u))) scale(0.92);
}

.mi-beat-leave-to {
  opacity: 0;
  transform: translateX(-50%) translateY(calc(2 * var(--u)));
}

@media (prefers-reduced-motion: reduce) {
  .mi-lamp,
  .mi-lamp.is-searching {
    animation: none;
  }
}

/* ── Ворона on a rope (dossier round), right edge ────────────────────── */
/* Clips are 720×1280 (9:16); the rope runs off their top edge, Ворона hangs in the lower half
   and swings out to the right in the loop. */
.mi-rope-crow {
  position: absolute;
  /* Ворона's body spans ~57–90% of the clip's height and swings out to ~89% of its width:
     she hangs above folder Б's «+1000» and never leaves the right edge. */
  left: calc(73.2 * var(--u)); /* hugging the right edge; the swing's kick just brushes it */
  top: calc(-4 * var(--u)); /* head ≈19u, feet ≈45u: below the middle; the rope still runs off the top */
  width: calc(32.4 * var(--u));
  height: calc(57.6 * var(--u));
  z-index: 5;
  pointer-events: none;
  /* Centre stage (bigger) → her spot at the right edge; origin = her rope, so she stays on it. */
  transform-origin: 45% 0;
  transition: transform 1.3s cubic-bezier(0.65, 0, 0.35, 1);
  /* Warm the studio-lit clip toward the lamp-lit office. */
  filter: brightness(0.9) sepia(0.08) drop-shadow(0 calc(1 * var(--u)) calc(1.4 * var(--u)) rgba(0, 0, 0, 0.45));
}
.mi-rope-video {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: contain;
  visibility: hidden;
}
.mi-rope-crow.is-in .mi-rope-video.is-in,
.mi-rope-crow.is-loop .mi-rope-video.is-loop {
  visibility: visible;
}

/* Her right-edge spot puts her centre at ≈87.8u; centre stage is 50u (lifted a little, since the
   1.2× scale from the rope's top pushes her down). */
.mi-rope-crow.is-center {
  transform: translate(calc(-37.8 * var(--u)), calc(-9.4 * var(--u))) scale(1.2);
}

/* Painted office (public/images/missions/r2-office.jpg, 16:9, wall + window only): it fills the
   whole screen anchored left, so the window and the cork board are always in shot; the coded
   desk stands in front of the wall. Nothing is pinned to the picture, so any aspect works. */
.is-dossier.has-photo .mi-backdrop-img {
  position: fixed;
  inset: 0;
  width: 100vw;
  height: 100vh;
  object-fit: cover;
  object-position: 0% 50%;
  filter: brightness(0.72) saturate(0.85);
}

/* Cold open shadow: darker overall, near-black at the edges; lifts with the lamp. */
.mi-shroud {
  position: absolute;
  inset: calc(-12 * var(--u)) calc(-30 * var(--u));
  z-index: 4;
  pointer-events: none;
  background: radial-gradient(ellipse 26% 52% at 50% 46%, rgba(3, 4, 10, 0.42) 0%, rgba(3, 4, 10, 0.76) 55%, rgba(1, 2, 6, 0.9) 100%);
  opacity: 0;
  transition: opacity 1.4s ease;
}
.stage-dark .mi-shroud { opacity: 1; }
/* No lamp in the dark: it fades in with its light. */
.is-dossier .mi-lamp { transition: opacity 0.5s ease; }
.is-dossier.stage-dark .mi-lamp { opacity: 0; }

/* ── The set (camera) ─────────────────────────────────────────────────── */
.mi-set,
.mi-set-lit {
  position: absolute;
  inset: 0;
}

/* ── Painted vault room: the photo's safe gets the coded door furniture ─ */
/* Image 1672×941 = the 16:9 stage exactly (1px = 100/1672 u). Door panel x 609–1061, y 425–847;
   painted keyhole at (639, 821). */
.mi-set.is-photo {
  transform-origin: 50% 67.5%; /* the safe */
  transition: transform 1.6s cubic-bezier(0.65, 0, 0.35, 1);
}
.stage-props .mi-set.is-photo { transform: scale(1.03); }
.stage-title .mi-set.is-photo { transform: scale(1.015); }
/* Push-in: the safe's door fills the gap between the docked title (≈10u) and the rule card (≈43u). */
.is-docked .mi-set.is-photo { transform: translateY(calc(-11.5 * var(--u))) scale(1.25); }

.mi-set.is-photo .mi-set-lit {
  filter: brightness(0.1);
  transition: filter 600ms ease;
}
.stage-lit .mi-set.is-photo .mi-set-lit { filter: brightness(0.5); }
.stage-props .mi-set.is-photo .mi-set-lit { filter: brightness(0.8); }
.stage-title .mi-set.is-photo .mi-set-lit { filter: brightness(0.62); }
.is-docked .mi-set.is-photo .mi-set-lit { filter: brightness(0.95); }

.mi-set.is-photo .mi-backdrop-img {
  inset: 0;
  filter: none;
}
.mi-set.is-photo .mi-vignette {
  inset: 0;
  background: radial-gradient(ellipse 75% 75% at 50% 60%, transparent 50%, rgba(0, 0, 0, 0.55) 100%);
}

.mi-set.is-photo .mi-vault {
  left: calc(36.42 * var(--u));
  top: calc(25.42 * var(--u));
  width: calc(27.03 * var(--u));
  height: calc(25.21 * var(--u));
  filter: none;
  transform: none;
}
.mi-set.is-photo .mi-vault-rim { display: none; }
.mi-set.is-photo .mi-vault-face {
  inset: 0;
  border-radius: 0;
  background: none;
  box-shadow: none;
}
/* Light leaks round the door seam once the code locks. */
.mi-set.is-photo .mi-vault-glow {
  inset: calc(-0.5 * var(--u));
  border-radius: calc(0.4 * var(--u));
  background: none;
  box-shadow: 0 0 calc(1.6 * var(--u)) calc(0.5 * var(--u)) rgba(255, 220, 140, 0.85);
}
/* The dials sit in a recessed steel plate, like they were always part of the door. */
.mi-set.is-photo .mi-dials {
  top: calc(2 * var(--u));
  padding: calc(1 * var(--u)) calc(1.4 * var(--u)) calc(1.1 * var(--u));
  border-radius: calc(0.8 * var(--u));
  background: linear-gradient(180deg, rgba(20, 24, 31, 0.55), rgba(40, 46, 56, 0.35));
  box-shadow:
    inset 0 calc(0.3 * var(--u)) calc(0.8 * var(--u)) rgba(0, 0, 0, 0.65),
    0 calc(0.12 * var(--u)) 0 rgba(255, 255, 255, 0.18);
}
.mi-set.is-photo .mi-wheel { top: 75%; }
.mi-set.is-photo .mi-keyhole {
  left: 6.66%;
  top: 93.9%;
  bottom: auto;
  width: calc(1 * var(--u));
  height: calc(1.5 * var(--u));
  margin: calc(-0.75 * var(--u)) 0 0 calc(-0.5 * var(--u));
  background: transparent; /* the painted keyhole shows through */
}
.mi-set.is-photo .mi-key { bottom: calc(0.2 * var(--u)); }
.mi-set.is-photo .mi-chip-one { left: calc(-14 * var(--u)); top: calc(9 * var(--u)); }
/* Wide shot: the title hangs in the dark between the roof and the safe, not over the dials. */
.is-vault.has-photo .mi-header-slot:not(.is-docked) { top: calc(12.5 * var(--u)); }
.mi-set.is-photo .mi-points.is-vault { right: calc(-9 * var(--u)); top: calc(1 * var(--u)); }

/* ── Storm through the glass roof ─────────────────────────────────────── */
.mi-storm {
  position: absolute;
  inset: 0;
  pointer-events: none;
  z-index: 3;
}
.mi-flash {
  position: absolute;
  inset: 0;
}
/* The sky panes light up around the strike (the roof is the top ~13u of the image). */
.mi-flash-sky {
  position: absolute;
  left: 0;
  right: 0;
  top: 0;
  height: calc(14 * var(--u));
  background: radial-gradient(ellipse 30% 120% at var(--fx) 0%, rgba(200, 220, 255, 0.95) 0%, rgba(120, 160, 255, 0.35) 45%, transparent 75%);
  mix-blend-mode: screen;
  opacity: 0;
  animation: mi-strike 0.9s ease-out both;
}
.mi-flash:not(.is-strong) .mi-flash-sky { animation-name: mi-strike-soft; }
.mi-bolt-svg {
  position: absolute;
  left: 0;
  top: 0;
  width: 100%;
  height: calc(14 * var(--u));
  overflow: visible;
  opacity: 0;
  filter: drop-shadow(0 0 calc(0.5 * var(--u)) #bcd2ff) drop-shadow(0 0 calc(1.4 * var(--u)) #6f95ff);
  animation: mi-bolt 0.9s linear both;
}
.mi-bolt-svg path {
  fill: none;
  stroke: #f4f8ff;
  stroke-width: 0.35;
  stroke-linejoin: round;
  vector-effect: non-scaling-stroke;
  stroke-width: calc(0.28 * var(--u));
}
.mi-bolt-svg path.is-branch { stroke-width: calc(0.14 * var(--u)); opacity: 0.8; }
/* Cold light through the roof washes the whole room for a blink. */
.mi-flash-wash {
  position: absolute;
  inset: 0;
  background: linear-gradient(180deg, rgba(170, 195, 255, 0.5) 0%, rgba(140, 170, 255, 0.18) 55%, rgba(140, 170, 255, 0.1) 100%);
  mix-blend-mode: screen;
  opacity: 0;
  animation: mi-strike 0.9s ease-out both;
}
.mi-flash:not(.is-strong) .mi-flash-wash { animation-name: mi-strike-soft; }
@keyframes mi-strike {
  0% { opacity: 0; }
  4% { opacity: 1; }
  12% { opacity: 0.15; }
  20% { opacity: 0.85; }
  34% { opacity: 0.1; }
  100% { opacity: 0; }
}
@keyframes mi-strike-soft {
  0% { opacity: 0; }
  8% { opacity: 0.45; }
  22% { opacity: 0.08; }
  32% { opacity: 0.3; }
  100% { opacity: 0; }
}
@keyframes mi-bolt {
  0% { opacity: 0; }
  3% { opacity: 1; }
  11% { opacity: 0; }
  19% { opacity: 1; }
  28% { opacity: 0; }
  100% { opacity: 0; }
}

/* ── Iris in/out (index.vue wraps this in <Transition name="mi-iris">) ── */
.mi.mi-iris-enter-active {
  transition: clip-path 0.75s cubic-bezier(0.65, 0, 0.35, 1);
}
.mi.mi-iris-leave-active {
  transition: clip-path 0.85s cubic-bezier(0.65, 0, 0.35, 1), transform 0.85s cubic-bezier(0.65, 0, 0.35, 1);
}
.mi.mi-iris-enter-from {
  clip-path: circle(0% at 50% 50%);
}
.mi.mi-iris-enter-to,
.mi.mi-iris-leave-from {
  clip-path: circle(75% at 50% 50%);
}
/* Out: the iris closes onto the props (the safe / the folders) as the wheel lights up around it. */
.mi.mi-iris-leave-to {
  clip-path: circle(0% at 50% 47%);
  transform: scale(1.12);
}
@media (prefers-reduced-motion: reduce) {
  .mi.mi-iris-enter-active,
  .mi.mi-iris-leave-active { transition: opacity 0.4s ease; }
  .mi.mi-iris-enter-from,
  .mi.mi-iris-leave-to { clip-path: none; transform: none; opacity: 0; }
  .mi-bolt-svg, .mi-flash-sky, .mi-flash-wash { animation-duration: 0.01s; }
}
</style>

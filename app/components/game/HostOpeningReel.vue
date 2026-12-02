<script setup lang="ts">
import {
  playSfxSample,
  synthAnswerLock,
  synthComicPop,
  synthPointsPop,
  synthWhoosh,
} from '~/utils/soundSynthesizer'
import IntroWarp from '~/components/game/IntroWarp.vue'

export type OpeningFact = {
  tag: string
  badge: string
  headline: string
  visualType: 'survey' | 'device' | 'slider' | 'counter' | 'scoring' | 'ab' | 'duel' | 'order' | 'crown'
}

type ReelPhase = 'off' | 'cutscene' | 'in' | 'loop' | 'out'

const STUDENT_REPLIES = [
  {
    key: 'coffee',
    quote: '«Кофе вместо завтрака ☕»',
    color: '#ff3b8d',
    hair: '#4a2511',
    skin: '#fbd3b6',
    shirt: '#ff3b8d',
    accessory: 'headphones' as const,
    tilt: '-2deg',
    delay: '250ms',
    checkDelay: '950ms',
  },
  {
    key: 'deadline',
    quote: '«Сдаю ровно в 23:59 😅»',
    color: '#2563eb',
    hair: '#1e293b',
    skin: '#f6c49e',
    shirt: '#2563eb',
    accessory: 'glasses' as const,
    tilt: '1.8deg',
    delay: '1050ms',
    checkDelay: '1750ms',
  },
  {
    key: 'firstclass',
    quote: '«К первой паре? Не-а!»',
    color: '#f59e0b',
    hair: '#78350f',
    skin: '#ffe0c8',
    shirt: '#f59e0b',
    accessory: 'cap' as const,
    tilt: '1.6deg',
    delay: '1850ms',
    checkDelay: '2550ms',
  },
  {
    key: 'library',
    quote: '«Живу в библиотеке 📚»',
    color: '#10b981',
    hair: '#0f172a',
    skin: '#f3c19d',
    shirt: '#10b981',
    accessory: 'beanie' as const,
    tilt: '-1.8deg',
    delay: '2650ms',
    checkDelay: '3350ms',
  },
] as const

const props = defineProps<{
  fact: OpeningFact | null
  slideIndex: number
  roundLabel: string
  roundTitle: string
  muted: boolean
}>()

const phase = ref<ReelPhase>('off')
const videoRef = ref<HTMLVideoElement | null>(null)
const headerDocked = ref(false)
const beatsVisible = ref(false)

// Animated live state for Format 1 demos
const sliderVal = ref(24)
const sliderSubmitted = ref(false)
const sliderPressing = ref(false)
const scoringLoopKey = ref(0)

let generation = 0
let resolveCurrent: (() => void) | null = null
let loopExitResolve: (() => void) | null = null
let loopExitArmed = false
let stopped = false

let sliderRaf = 0
let scoringTimer = 0
let beatSoundTimer = 0
let introGlideTimer = 0
let introBeatsTimer = 0

const clearIntroTimers = () => {
  if (introGlideTimer) {
    window.clearTimeout(introGlideTimer)
    introGlideTimer = 0
  }
  if (introBeatsTimer) {
    window.clearTimeout(introBeatsTimer)
    introBeatsTimer = 0
  }
}

const startLoopIntro = () => {
  clearIntroTimers()
  headerDocked.value = false
  beatsVisible.value = false
  if (!props.muted) {
    try { synthComicPop(0.065) } catch { /* ignore */ }
  }
  // Measured from the loop start (= 5.04s into the round-1 intro track): the header docks
  // and the beats appear in the pause before the explanation starts (track 12.5s).
  introGlideTimer = window.setTimeout(() => {
    headerDocked.value = true
  }, 4600)
  introBeatsTimer = window.setTimeout(() => {
    beatsVisible.value = true
  }, 6300)
}

const stopBeatAnimations = () => {
  if (sliderRaf) {
    cancelAnimationFrame(sliderRaf)
    sliderRaf = 0
  }
  if (scoringTimer) {
    window.clearInterval(scoringTimer)
    scoringTimer = 0
  }
  if (beatSoundTimer) {
    window.clearTimeout(beatSoundTimer)
    beatSoundTimer = 0
  }
  sliderSubmitted.value = false
  sliderPressing.value = false
}

const easeInOutCubic = (t: number) =>
  t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2

const startSliderDemo = () => {
  stopBeatAnimations()
  const CYCLE_MS = 5400
  let startedAt = 0
  let lockedSoundPlayed = false
  let lastCycle = -1

  const tick = (now: number) => {
    if (!startedAt) startedAt = now
    const elapsed = now - startedAt
    const cycle = Math.floor(elapsed / CYCLE_MS)
    const t = elapsed % CYCLE_MS

    if (cycle !== lastCycle) {
      lastCycle = cycle
      sliderSubmitted.value = false
      sliderPressing.value = false
    }

    if (t < 700) {
      sliderVal.value = 24
    } else if (t < 2200) {
      const k = easeInOutCubic((t - 700) / 1500)
      sliderVal.value = Math.round(24 + (78 - 24) * k)
    } else if (t < 3250) {
      const k = easeInOutCubic((t - 2200) / 1050)
      sliderVal.value = Math.round(78 - (78 - 64) * k)
    } else {
      sliderVal.value = 64
    }

    sliderPressing.value = t >= 3450 && t < 3750
    const isSent = t >= 3750 && t < 5250
    if (isSent && !sliderSubmitted.value) {
      sliderSubmitted.value = true
      if (cycle === 0 && !lockedSoundPlayed && !props.muted) {
        lockedSoundPlayed = true
        try { synthAnswerLock(0.065) } catch { /* ignore */ }
      }
    } else if (!isSent && sliderSubmitted.value) {
      sliderSubmitted.value = false
    }

    sliderRaf = requestAnimationFrame(tick)
  }

  sliderRaf = requestAnimationFrame(tick)
}

const startDeviceDemo = () => {
  stopBeatAnimations()
  if (!props.muted) {
    beatSoundTimer = window.setTimeout(() => {
      if (phase.value === 'loop' && props.fact?.visualType === 'device' && !props.muted) {
        try { synthComicPop(0.065) } catch { /* ignore */ }
      }
    }, 2050)
  }
}

const startScoringDemo = () => {
  stopBeatAnimations()
  scoringLoopKey.value += 1
  if (!props.muted) {
    beatSoundTimer = window.setTimeout(() => {
      if (phase.value === 'loop' && props.fact?.visualType === 'scoring' && !props.muted) {
        try { synthPointsPop('perfect', 0.065) } catch { /* ignore */ }
      }
    }, 3400)
  }
  scoringTimer = window.setInterval(() => {
    scoringLoopKey.value += 1
  }, 11500)
}

const syncBeatAnimations = () => {
  if (phase.value !== 'loop' || !beatsVisible.value || !props.fact) {
    stopBeatAnimations()
    return
  }
  if (!props.muted) {
    try { synthComicPop(0.085) } catch { /* ignore */ }
  }
  if (props.fact.visualType === 'slider') {
    startSliderDemo()
  } else if (props.fact.visualType === 'device') {
    startDeviceDemo()
  } else if (props.fact.visualType === 'scoring') {
    startScoringDemo()
  } else {
    stopBeatAnimations()
  }
}

watch(
  () => [phase.value, beatsVisible.value, props.slideIndex, props.fact?.visualType] as const,
  () => {
    syncBeatAnimations()
  },
)

watch(() => props.muted, (muted) => {
  const video = videoRef.value
  if (video) video.muted = muted
})

onBeforeUnmount(() => {
  clearIntroTimers()
  stopBeatAnimations()
})

// ── Seam mask ────────────────────────────────────────────────────────────
// The cloud clips (enter → loop → loop … → exit) don't line up perfectly at their cuts,
// and swapping `src` on one <video> can flash an empty frame while the next clip loads.
// At each cut we freeze the outgoing frame on a canvas laid over the video, switch clips
// underneath, then dissolve the canvas away once the new clip's first frame is on screen.
const SEAM_FADE_MS = 360
const seamRef = ref<HTMLCanvasElement | null>(null)
const seamState = ref<'off' | 'hold' | 'fade'>('off')
let seamTimer = 0
let seamToken = 0

const clearSeamTimer = () => {
  if (seamTimer) {
    window.clearTimeout(seamTimer)
    seamTimer = 0
  }
}

const resetSeam = () => {
  seamToken += 1
  clearSeamTimer()
  seamState.value = 'off'
}

/** Freeze the current frame over the video. Only for cuts between cloud clips. */
const holdSeam = (video: HTMLVideoElement) => {
  if (phase.value !== 'in' && phase.value !== 'loop' && phase.value !== 'out') return false
  const canvas = seamRef.value
  if (!canvas || video.readyState < 2 || !video.videoWidth) return false
  try {
    if (canvas.width !== video.videoWidth) canvas.width = video.videoWidth
    if (canvas.height !== video.videoHeight) canvas.height = video.videoHeight
    canvas.getContext('2d')?.drawImage(video, 0, 0, canvas.width, canvas.height)
  } catch {
    return false
  }
  seamToken += 1
  clearSeamTimer()
  seamState.value = 'hold'
  return true
}

/** Dissolve the frozen frame once the video presents a frame of the next clip. */
const releaseSeam = (video: HTMLVideoElement) => {
  if (seamState.value !== 'hold') return
  const token = seamToken
  let done = false
  const fade = () => {
    if (done || token !== seamToken) return
    done = true
    clearSeamTimer()
    seamState.value = 'fade'
    seamTimer = window.setTimeout(() => {
      if (token === seamToken) seamState.value = 'off'
    }, SEAM_FADE_MS + 40)
  }
  const rvfc = (video as HTMLVideoElement & {
    requestVideoFrameCallback?: (cb: () => void) => number
  }).requestVideoFrameCallback
  if (typeof rvfc === 'function') rvfc.call(video, fade)
  else video.addEventListener('playing', () => window.setTimeout(fade, 50), { once: true })
  // Never leave a frozen frame up if the next clip stalls.
  seamTimer = window.setTimeout(fade, 1500)
}

// ── Cutscene iris ────────────────────────────────────────────────────────
// The intro opens from the vortex at the centre of its first frame: the video sits behind a
// closed circle on navy (matching the lobby wipe) and the circle opens once a frame is on screen.
const irisOpen = ref(false)

const openIrisOnFirstFrame = (video: HTMLVideoElement, gen: number) => {
  let done = false
  const open = () => {
    if (done || gen !== generation || phase.value !== 'cutscene') return
    done = true
    irisOpen.value = true
    if (!props.muted) playSfxSample('zoom_through', 0.5, () => synthWhoosh(0.3))
  }
  const rvfc = (video as HTMLVideoElement & {
    requestVideoFrameCallback?: (cb: () => void) => number
  }).requestVideoFrameCallback
  if (typeof rvfc === 'function') rvfc.call(video, open)
  else video.addEventListener('playing', () => window.setTimeout(open, 50), { once: true })
}

const clearHandlers = (video: HTMLVideoElement) => {
  video.onended = null
  video.onerror = null
  video.onloadedmetadata = null
  video.onloadeddata = null
}

const finishCurrent = () => {
  const resolve = resolveCurrent
  resolveCurrent = null
  resolve?.()
}

const skip = () => {
  const video = videoRef.value
  try {
    video?.pause()
  } catch {
    // ignore
  }
  finishCurrent()
}

const isFadingOut = ref(false)
let fadeOutTimer: number | null = null

const stop = () => {
  if (fadeOutTimer !== null) {
    window.clearTimeout(fadeOutTimer)
    fadeOutTimer = null
  }
  isFadingOut.value = false
  stopped = true
  generation += 1
  loopExitArmed = false
  resetSeam()
  irisOpen.value = false
  clearIntroTimers()
  headerDocked.value = false
  beatsVisible.value = false
  stopBeatAnimations()
  const exit = loopExitResolve
  loopExitResolve = null
  exit?.()
  finishCurrent()
  const video = videoRef.value
  if (video) {
    clearHandlers(video)
    try {
      video.pause()
    } catch {
      // ignore
    }
    video.removeAttribute('src')
    video.load()
  }
  phase.value = 'off'
}

const fadeOutAndStop = (durationMs = 850) => {
  if (phase.value === 'off' || stopped) {
    stop()
    return Promise.resolve()
  }
  isFadingOut.value = true
  return new Promise<void>((resolve) => {
    if (fadeOutTimer !== null) window.clearTimeout(fadeOutTimer)
    fadeOutTimer = window.setTimeout(() => {
      fadeOutTimer = null
      isFadingOut.value = false
      stop()
      resolve()
    }, durationMs)
  })
}

const playOnce = async (src: string, nextPhase: Exclude<ReelPhase, 'off' | 'loop'>, isCurrent: () => boolean) => {
  const seamHeld = videoRef.value ? holdSeam(videoRef.value) : false
  stopped = false
  const gen = ++generation
  clearIntroTimers()
  headerDocked.value = false
  beatsVisible.value = false
  irisOpen.value = false
  phase.value = nextPhase
  await nextTick()
  const video = videoRef.value
  if (!video || gen !== generation) return

  await new Promise<void>((resolve) => {
    let settled = false
    let stall = 0
    const finish = () => {
      if (settled) return
      if (gen !== generation && !stopped) return
      settled = true
      window.clearTimeout(stall)
      window.clearInterval(poll)
      if (resolveCurrent === finish) resolveCurrent = null
      clearHandlers(video)
      resolve()
    }
    resolveCurrent = finish
    const poll = window.setInterval(() => {
      if (!isCurrent() || stopped) finish()
    }, 120)
    stall = window.setTimeout(finish, 150000)
    video.onerror = finish
    video.onended = finish
    video.onloadedmetadata = () => {
      if (!Number.isFinite(video.duration)) return
      window.clearTimeout(stall)
      stall = window.setTimeout(finish, Math.round(video.duration * 1000) + 4000)
    }
    video.loop = false
    video.muted = props.muted
    video.playsInline = true
    try {
      video.pause()
    } catch {
      // ignore
    }
    video.src = src
    video.load()
    const start = () => {
      if (gen !== generation || settled) return
      if (seamHeld) releaseSeam(video)
      if (nextPhase === 'cutscene') openIrisOnFirstFrame(video, gen)
      void video.play().catch(() => {
        video.muted = true
        void video.play().catch(() => {})
      })
    }
    if (video.readyState >= 2) start()
    else video.onloadeddata = start
  })
}

const beginLoop = async (src: string) => {
  if (videoRef.value) holdSeam(videoRef.value)
  stopped = false
  generation += 1
  startLoopIntro()
  phase.value = 'loop'
  loopExitArmed = false
  loopExitResolve = null
  await nextTick()
  const video = videoRef.value
  if (!video) return
  clearHandlers(video)
  video.loop = false
  video.muted = true
  video.playsInline = true
  video.src = src
  video.load()
  const start = () => {
    releaseSeam(video)
    void video.play().catch(() => {})
  }
  video.onloadeddata = start
  video.onended = () => {
    if (loopExitArmed && loopExitResolve) {
      const done = loopExitResolve
      loopExitResolve = null
      loopExitArmed = false
      video.onended = null
      done()
      return
    }
    // The loop's last and first frames don't quite match: mask the wrap too.
    if (holdSeam(video)) releaseSeam(video)
    try {
      video.currentTime = 0
    } catch {
      // ignore
    }
    void video.play().catch(() => {})
  }
  if (video.readyState >= 2) start()
}

const exitLoop = async (src: string, isCurrent: () => boolean) => {
  const video = videoRef.value
  if (!video || stopped) return
  await new Promise<void>((resolve) => {
    if (stopped || !isCurrent()) {
      resolve()
      return
    }
    const atEnd = video.ended || (Number.isFinite(video.duration) && video.duration > 0 && video.currentTime >= video.duration - 0.08 && video.paused)
    if (atEnd) {
      resolve()
      return
    }
    loopExitResolve = resolve
    loopExitArmed = true
  })
  if (stopped || !isCurrent()) return
  await playOnce(src, 'out', isCurrent)
}

defineExpose({ playOnce, beginLoop, exitLoop, stop, skip, fadeOutAndStop })
</script>

<template>
  <div
    v-if="phase !== 'off'"
    class="opening-reel"
    :class="{ 'is-fading-out': isFadingOut, 'is-cutscene': phase === 'cutscene' }"
  >
    <div class="opening-reel-frame">
      <video
        ref="videoRef"
        class="opening-reel-video"
        :class="{
          'is-cloud-clip': phase !== 'cutscene',
          'is-iris': phase === 'cutscene',
          'is-iris-open': phase === 'cutscene' && irisOpen,
        }"
        playsinline
        webkit-playsinline
        preload="auto"
      />
      <!-- 0:00–0:45: coded warp over the playing video (its soundtrack + clock), then dissolves into it. -->
      <IntroWarp
        v-if="phase === 'cutscene'"
        :video="videoRef"
        class="opening-reel-video is-iris"
        :class="{ 'is-iris-open': irisOpen }"
      />
      <canvas
        ref="seamRef"
        class="opening-reel-video opening-reel-seam is-cloud-clip"
        :class="{ 'is-hold': seamState === 'hold', 'is-fade': seamState === 'fade' }"
        aria-hidden="true"
      />

      <button
        v-if="phase === 'cutscene'"
        type="button"
        class="opening-reel-skip"
        @click="skip"
      >
        Пропустить
      </button>

      <Transition name="stage-cloud">
        <div v-if="phase === 'loop' && fact" class="opening-reel-safe">
          <!-- TOP SHOW HEADER (SPAWNS AT CENTER, THEN GLIDES UP) -->
          <div class="jb-header-slot" :class="{ 'is-docked': headerDocked }">
            <header class="jb-header">
              <div class="jb-round-stamp">
                <span class="jb-stamp-star">★</span>
                <span>{{ roundLabel }}</span>
                <span class="jb-stamp-star">★</span>
                <em class="jb-stamp-tag">ПРАВИЛА</em>
              </div>

              <h2 class="jb-title" :data-text="roundTitle">{{ roundTitle }}</h2>
            </header>
          </div>

          <!-- CENTER DYNAMIC ANIMATED BEAT -->
          <Transition name="reel-beat" mode="out-in">
            <div
              v-if="beatsVisible"
              :key="slideIndex"
              class="jb-beat"
              :class="{ 'is-split': fact.visualType === 'slider' }"
            >
              <div class="jb-beat-head">
                <p class="jb-headline">{{ fact.headline }}</p>

                <svg
                  v-if="fact.visualType === 'slider'"
                  class="jb-split-arrow"
                  viewBox="0 0 180 56"
                  fill="none"
                  aria-hidden="true"
                >
                  <path
                    d="M8 38C56 10 112 10 156 32"
                    stroke="#0c234a"
                    stroke-width="7"
                    stroke-linecap="round"
                  />
                  <path
                    d="M8 38C56 10 112 10 156 32"
                    stroke="#facc15"
                    stroke-width="3.2"
                    stroke-linecap="round"
                  />
                  <path
                    d="M142 15L168 37L134 44Z"
                    fill="#ff3b8d"
                    stroke="#0c234a"
                    stroke-width="4.5"
                    stroke-linejoin="round"
                  />
                </svg>
              </div>

              <!-- BEAT 1: HSE STUDENTS ANSWERING ABOUT THEIR LIFE & STUDY -->
              <div v-if="fact.visualType === 'survey'" class="jb-stage jb-stage-students" aria-hidden="true">
                <div class="jb-students-grid">
                  <div
                    v-for="s in STUDENT_REPLIES"
                    :key="s.key"
                    class="jb-student-reply"
                    :style="{
                      '--tab': s.color,
                      '--tilt': s.tilt,
                      '--delay': s.delay,
                      '--check-delay': s.checkDelay,
                    }"
                  >
                    <div class="jb-student-ava">
                      <svg viewBox="0 0 80 80" fill="none" xmlns="http://www.w3.org/2000/svg">
                        <!-- Shoulders / shirt -->
                        <path
                          d="M14 78 C15 60, 26 54, 40 54 C54 54, 65 60, 66 78 Z"
                          :fill="s.shirt"
                          stroke="#111111"
                          stroke-width="3.5"
                          stroke-linejoin="round"
                        />
                        <!-- Back hair for longer styles / silhouette -->
                        <circle
                          cx="40"
                          cy="33"
                          r="19"
                          :fill="s.hair"
                          stroke="#111111"
                          stroke-width="3.5"
                        />
                        <!-- Ears -->
                        <circle cx="21" cy="37" r="4.5" :fill="s.skin" stroke="#111111" stroke-width="3" />
                        <circle cx="59" cy="37" r="4.5" :fill="s.skin" stroke="#111111" stroke-width="3" />
                        <!-- Head / face -->
                        <circle
                          cx="40"
                          cy="36"
                          r="16.5"
                          :fill="s.skin"
                          stroke="#111111"
                          stroke-width="3.5"
                        />
                        <!-- Hair fringe -->
                        <path
                          d="M23.5 32 C25 21, 34 18, 42 19 C50 20, 56 24, 56.5 32 C50 27, 43 26, 36 28 C30 29.5, 26 31, 23.5 32 Z"
                          :fill="s.hair"
                          stroke="#111111"
                          stroke-width="3"
                          stroke-linejoin="round"
                        />
                        <!-- Eyes -->
                        <circle cx="34" cy="37" r="2.3" fill="#111111" />
                        <circle cx="46" cy="37" r="2.3" fill="#111111" />
                        <!-- Happy cartoon smile -->
                        <path
                          d="M34 43.5 Q40 48 46 43.5"
                          stroke="#111111"
                          stroke-width="3"
                          stroke-linecap="round"
                          fill="none"
                        />
                        <!-- Distinctive student accessories -->
                        <g v-if="s.accessory === 'headphones'">
                          <path
                            d="M20 35 C20 18, 60 18, 60 35"
                            stroke="#111111"
                            stroke-width="5.5"
                            stroke-linecap="round"
                            fill="none"
                          />
                          <path
                            d="M20 35 C20 18, 60 18, 60 35"
                            stroke="#ffe14d"
                            stroke-width="2.5"
                            stroke-linecap="round"
                            fill="none"
                          />
                          <rect x="15" y="31" width="7.5" height="13" rx="3.5" fill="#111111" />
                          <rect x="57.5" y="31" width="7.5" height="13" rx="3.5" fill="#111111" />
                        </g>
                        <g v-else-if="s.accessory === 'glasses'">
                          <rect x="27" y="32.5" width="10.5" height="8" rx="3" fill="rgba(255,255,255,0.45)" stroke="#111111" stroke-width="2.8" />
                          <rect x="42.5" y="32.5" width="10.5" height="8" rx="3" fill="rgba(255,255,255,0.45)" stroke="#111111" stroke-width="2.8" />
                          <line x1="37.5" y1="36.5" x2="42.5" y2="36.5" stroke="#111111" stroke-width="2.8" />
                        </g>
                        <g v-else-if="s.accessory === 'cap'">
                          <path
                            d="M22 28 C23 16, 56 16, 58 28 Z"
                            fill="#00b4ff"
                            stroke="#111111"
                            stroke-width="3"
                            stroke-linejoin="round"
                          />
                          <path
                            d="M22 27.5 L66 29.5 L57 24.5 Z"
                            fill="#ffe14d"
                            stroke="#111111"
                            stroke-width="2.8"
                            stroke-linejoin="round"
                          />
                        </g>
                        <g v-else-if="s.accessory === 'beanie'">
                          <path
                            d="M22 28 C23 14, 57 14, 58 28 Z"
                            fill="#a855f7"
                            stroke="#111111"
                            stroke-width="3"
                            stroke-linejoin="round"
                          />
                          <rect x="21" y="24" width="38" height="6.5" rx="3" fill="#ffe14d" stroke="#111111" stroke-width="2.8" />
                        </g>
                      </svg>
                    </div>
                    <div class="jb-bubble">
                      <span class="jb-bubble-text">{{ s.quote }}</span>
                      <span class="jb-bubble-check">✓</span>
                    </div>
                  </div>
                </div>

                <div class="jb-survey-stamp">
                  <span>ОТВЕТЫ</span>
                  <small>СОБРАНЫ ✓</small>
                </div>
              </div>

              <!-- BEAT 2: SAME QUESTIONS SENT TO PLAYERS' MOBILE PHONES -->
              <div v-else-if="fact.visualType === 'device'" class="jb-stage jb-stage-device" aria-hidden="true">
                <div class="jb-device-flow">
                  <div class="jb-dev-source">
                    <span class="jb-dev-qmark">?</span>
                    <small>ВОПРОСЫ ВШЭ</small>
                  </div>

                  <div class="jb-dev-lane">
                    <div class="jb-dev-dots">
                      <span />
                      <span />
                      <span />
                      <span />
                    </div>
                    <div class="jb-dev-packet">
                      <span class="emo">❓</span>
                    </div>
                  </div>

                  <div class="jb-dev-phones">
                    <div class="jb-dev-phone is-back">
                      <div class="jb-dev-screen">
                        <span class="jb-dev-ping">?</span>
                      </div>
                    </div>

                    <div class="jb-dev-phone is-front">
                      <span class="jb-dev-wave w1" />
                      <span class="jb-dev-wave w2" />
                      <div class="jb-dev-notch" />
                      <div class="jb-dev-screen">
                        <div class="jb-dev-notif">
                          <span class="jb-dev-notif-tag">НОВОЕ ЗАДАНИЕ</span>
                          <span class="jb-dev-notif-q emo">❓</span>
                          <span class="jb-dev-notif-sub">УГАДАЙ %</span>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              <!-- BEAT 1 FALLBACK: 4 FAN-OUT DOSSIER CARDS -->
              <div v-else-if="fact.visualType === 'counter'" class="jb-stage jb-stage-cards" aria-hidden="true">
                <div class="jb-cards-fan">
                  <div
                    v-for="n in 4"
                    :key="n"
                    class="jb-qcard"
                    :class="`is-card-${n}`"
                    :style="{ '--delay': `${(n - 1) * 120}ms` }"
                  >
                    <div class="jb-qcard-top">ВОПРОС</div>
                    <div class="jb-qcard-num">{{ n }}</div>
                    <div class="jb-qcard-lines">
                      <span />
                      <span />
                    </div>
                    <div class="jb-qcard-mark">?</div>
                  </div>
                  <div class="jb-burst-sticker">
                    <span>×4</span>
                    <small>ФАКТА О ВШЭ</small>
                  </div>
                </div>
              </div>

              <!-- BEAT 2: BIG SIMPLE CARTOON PHONE SLIDER -->
              <div v-else-if="fact.visualType === 'slider'" class="jb-stage jb-stage-phone" aria-hidden="true">
                <div class="jb-phone-halo" :class="{ 'is-sent': sliderSubmitted }" />

                <div class="jb-phone" :class="{ 'is-submitted': sliderSubmitted }">
                  <div class="jb-phone-speaker" />

                  <div class="jb-phone-screen">
                    <div class="jb-phone-readout">
                      <span class="jb-phone-pct">{{ sliderVal }}<small>%</small></span>
                    </div>

                    <div class="jb-phone-track-wrap">
                      <div class="jb-phone-track">
                        <div class="jb-phone-fill" :style="{ width: `${sliderVal}%` }" />
                        <div class="jb-phone-thumb" :style="{ left: `${sliderVal}%` }" />
                      </div>
                      <div class="jb-phone-scale">
                        <span>0</span>
                        <span>100</span>
                      </div>
                    </div>

                    <div
                      class="jb-phone-btn"
                      :class="{ 'is-pressing': sliderPressing, 'is-done': sliderSubmitted }"
                    >
                      <span>{{ sliderSubmitted ? 'ПРИНЯТО! ✓' : 'ОТПРАВИТЬ' }}</span>
                      <span v-if="sliderPressing" class="jb-tap-ring" />
                    </div>
                  </div>
                </div>

                <!-- Popping comic sparks when answer locks in -->
                <div v-if="sliderSubmitted" class="jb-sparks">
                  <span class="jb-spark s1">★</span>
                  <span class="jb-spark s2">✦</span>
                  <span class="jb-spark s3">★</span>
                  <span class="jb-spark s4">+%</span>
                </div>
              </div>

              <!-- BEAT 3: BULLSEYE ACCURACY & POINTS BURST -->
              <div v-else-if="fact.visualType === 'scoring'" :key="scoringLoopKey" class="jb-stage jb-stage-scoring" aria-hidden="true">
                <div class="jb-meter-wrap">
                  <!-- Floating Points Popups -->
                  <div class="jb-score-pop is-far">
                    <span>+150</span>
                  </div>

                  <div class="jb-score-pop is-bullseye">
                    <b>+1000</b>
                    <small>В ЯБЛОЧКО!</small>
                  </div>

                  <!-- Truth Flag -->
                  <div class="jb-truth-flag">
                    <span>ПРАВДА · 70%</span>
                    <i />
                  </div>

                  <!-- Player Markers on the Bar -->
                  <div class="jb-pin is-far-pin">
                    <span>20%</span>
                  </div>
                  <div class="jb-pin is-close-pin">
                    <span>64%</span>
                  </div>

                  <!-- Accuracy Scale Bar -->
                  <div class="jb-meter-bar">
                    <div class="jb-meter-zone" />
                    <div class="jb-meter-ticks">
                      <span />
                      <span />
                      <span />
                      <span />
                      <span />
                    </div>
                  </div>

                  <div class="jb-meter-labels">
                    <span>0%</span>
                    <span>50%</span>
                    <span>100%</span>
                  </div>
                </div>
              </div>

              <!-- FALLBACK VISUALS FOR OTHER ROUND TYPES -->
              <div v-else-if="fact.visualType === 'ab'" class="jb-stage jb-stage-ab" aria-hidden="true">
                <div class="jb-ab-card is-a">ВАРИАНТ А</div>
                <div class="jb-ab-vs">VS</div>
                <div class="jb-ab-card is-b">ВАРИАНТ Б</div>
              </div>

              <div v-else-if="fact.visualType === 'duel'" class="jb-stage jb-stage-ab" aria-hidden="true">
                <div class="jb-ab-card is-a">ДУЭЛЬ 1</div>
                <div class="jb-ab-card is-b">ДУЭЛЬ 2</div>
              </div>

              <div v-else-if="fact.visualType === 'order'" class="jb-stage jb-stage-order" aria-hidden="true">
                <span class="jb-ord is-1">1 · МАКСИМУМ %</span>
                <span class="jb-ord-arrow">→</span>
                <span class="jb-ord is-2">2 · СРЕДНИЙ %</span>
                <span class="jb-ord-arrow">→</span>
                <span class="jb-ord is-3">3 · МИНИМУМ %</span>
              </div>

              <div v-else-if="fact.visualType === 'crown'" class="jb-stage jb-stage-crown" aria-hidden="true">
                <span class="jb-crown-badge">👑 РЕШАЮЩИЙ РАУНД</span>
              </div>
            </div>
          </Transition>
        </div>
      </Transition>
    </div>
  </div>
</template>

<style scoped>
.opening-reel {
  position: fixed;
  inset: 0;
  z-index: 90;
  display: flex;
  align-items: center;
  justify-content: center;
  background: #fff;
  opacity: 1;
  transition: opacity 0.85s cubic-bezier(0.22, 1, 0.36, 1);
  will-change: opacity;
}

.opening-reel.is-fading-out {
  opacity: 0;
  pointer-events: none;
}

.opening-reel-frame {
  --u: min(1vw, calc(1vh * 16 / 9));
  position: relative;
  width: 100%;
  height: 100%;
  background: #fff;
  overflow: hidden;
  user-select: none;
}

.opening-reel-video {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
  object-position: center center;
  background: #fff;
}

/* Cutscene: navy stage (continues the lobby wipe) with the video behind an opening circle. */
.opening-reel.is-cutscene,
.opening-reel.is-cutscene .opening-reel-frame,
.opening-reel.is-cutscene .opening-reel-video {
  background: #050b1e;
}

.opening-reel-video.is-iris {
  clip-path: circle(0% at 50% 50%);
}

.opening-reel-video.is-iris-open {
  clip-path: circle(75% at 50% 50%);
  transition: clip-path 760ms cubic-bezier(0.7, 0, 0.2, 1);
}

.opening-reel-video.is-cloud-clip {
  object-position: center 16%;
}

/* Frozen outgoing frame that dissolves over each cloud-clip cut (see holdSeam). */
.opening-reel-seam {
  background: transparent;
  opacity: 0;
  visibility: hidden;
  pointer-events: none;
}

.opening-reel-seam.is-hold {
  opacity: 1;
  visibility: visible;
  transition: none;
}

.opening-reel-seam.is-fade {
  opacity: 0;
  visibility: visible;
  transition: opacity 360ms ease-in-out;
}

.opening-reel-skip {
  position: absolute;
  top: 1rem;
  right: 1.2rem;
  z-index: 4;
  border: 0;
  border-radius: 999px;
  padding: 0.4rem 0.9rem;
  background: rgba(12, 35, 74, 0.55);
  color: rgba(255, 255, 255, 0.94);
  font-size: 0.75rem;
  font-weight: 800;
  letter-spacing: 0.14em;
  text-transform: uppercase;
  cursor: pointer;
}

.opening-reel-skip:hover {
  background: rgba(12, 35, 74, 0.8);
  color: #fff;
}

/* Safe zone aligns right below the sky/clouds line in round-loop.mp4 */
.opening-reel-safe {
  position: absolute;
  left: 4%;
  right: 4%;
  top: 22.5%;
  bottom: 2%;
  z-index: 2;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: flex-start;
  gap: calc(0.9 * var(--u));
  pointer-events: none;
}

/* ==================== HEADER (SPAWNS AT CENTER, THEN GLIDES UP SLOWLY) ==================== */
.jb-header-slot {
  position: relative;
  z-index: 4;
  transform: translateY(calc(12.5 * var(--u))) scale(1.24);
  transform-origin: center center;
  transition: transform 1.65s cubic-bezier(0.22, 1, 0.36, 1);
  will-change: transform;
}

.jb-header-slot.is-docked {
  transform: translateY(0) scale(1);
}

.jb-header {
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  animation: jbHeaderSlam 1.35s cubic-bezier(0.22, 1, 0.36, 1) both;
}

.jb-round-stamp {
  position: relative;
  z-index: 2;
  display: inline-flex;
  align-items: center;
  gap: calc(0.65 * var(--u));
  padding: calc(0.46 * var(--u)) calc(1.5 * var(--u));
  border-radius: 999px;
  background: #ff3b8d;
  border: calc(0.28 * var(--u)) solid #0c234a;
  box-shadow: 0 calc(0.36 * var(--u)) 0 #0c234a;
  color: #ffffff;
  font-size: calc(1.42 * var(--u));
  font-weight: 900;
  letter-spacing: 0.14em;
  text-transform: uppercase;
  transform: rotate(-2deg);
}

.jb-stamp-star {
  color: #facc15;
  text-shadow: 0 1px 0 #0c234a;
}

.jb-stamp-tag {
  font-style: normal;
  margin-left: calc(0.35 * var(--u));
  padding: calc(0.18 * var(--u)) calc(0.75 * var(--u));
  border-radius: 999px;
  background: #facc15;
  color: #0c234a;
  font-size: calc(1.06 * var(--u));
  font-weight: 900;
  letter-spacing: 0.1em;
}

.jb-title {
  margin: calc(0.52 * var(--u)) 0 0;
  font-size: calc(5.35 * var(--u));
  font-weight: 900;
  line-height: 0.96;
  letter-spacing: -0.02em;
  text-transform: uppercase;
  color: #ffffff;
  text-shadow:
    calc(-0.2 * var(--u)) calc(-0.2 * var(--u)) 0 #0c234a,
    calc(0.2 * var(--u)) calc(-0.2 * var(--u)) 0 #0c234a,
    calc(-0.2 * var(--u)) calc(0.2 * var(--u)) 0 #0c234a,
    calc(0.2 * var(--u)) calc(0.2 * var(--u)) 0 #0c234a,
    0 calc(-0.25 * var(--u)) 0 #0c234a,
    0 calc(0.38 * var(--u)) 0 #0c234a,
    0 calc(0.65 * var(--u)) 0 #2563eb,
    0 calc(0.95 * var(--u)) calc(1.2 * var(--u)) rgba(12, 35, 74, 0.22);
}

/* ==================== BEAT CONTENT ==================== */
.jb-beat {
  flex: 1;
  width: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: calc(1.8 * var(--u));
  min-height: 0;
}

.jb-beat-head {
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  gap: calc(0.8 * var(--u));
}

.jb-headline {
  margin: 0;
  max-width: 40ch;
  font-size: calc(3.2 * var(--u));
  font-weight: 900;
  line-height: 1.12;
  letter-spacing: -0.02em;
  color: #0c234a;
}

.jb-beat.is-split {
  flex-direction: row;
  align-items: center;
  justify-content: center;
  max-width: calc(76 * var(--u));
  gap: calc(5.2 * var(--u));
}

.jb-beat.is-split .jb-beat-head {
  flex: 1;
  max-width: calc(44 * var(--u));
  align-items: flex-start;
  text-align: left;
  gap: calc(1.5 * var(--u));
}

.jb-beat.is-split .jb-headline {
  max-width: 19ch;
  font-size: calc(3.4 * var(--u));
  line-height: 1.08;
}

.jb-split-arrow {
  width: calc(12.5 * var(--u));
  height: auto;
  margin-left: calc(0.5 * var(--u));
  filter: drop-shadow(0 calc(0.32 * var(--u)) 0 rgba(12, 35, 74, 0.16));
  animation: jbArrowNudge 2.4s ease-in-out infinite;
}

.jb-beat.is-split .jb-stage-phone {
  width: auto;
  flex: 0 0 auto;
}

.jb-stage {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
}

/* ==================== BEAT 1: HSE STUDENTS ANSWERING ==================== */
.jb-stage-students {
  position: relative;
  padding-top: calc(0.4 * var(--u));
}

.jb-students-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, calc(34 * var(--u))));
  gap: calc(1.7 * var(--u)) calc(2.4 * var(--u));
  align-items: center;
}

.jb-student-reply {
  display: flex;
  align-items: center;
  gap: calc(1.05 * var(--u));
  --arc: 0;
  animation:
    jbCardPop 1.05s cubic-bezier(0.22, 1, 0.36, 1) var(--delay, 0ms) both,
    jbCardFloat 4.2s ease-in-out calc(var(--delay, 0ms) + 1050ms) infinite;
}

.jb-student-ava {
  width: calc(7.3 * var(--u));
  height: calc(7.3 * var(--u));
  flex-shrink: 0;
  border-radius: 50%;
  background: var(--tab, #ff3b8d);
  border: calc(0.28 * var(--u)) solid #0c234a;
  box-shadow: 0 calc(0.42 * var(--u)) 0 #0c234a;
  overflow: hidden;
}

.jb-student-ava svg {
  width: 100%;
  height: 100%;
  display: block;
}

.jb-bubble {
  position: relative;
  flex: 1;
  min-height: calc(6.2 * var(--u));
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: calc(0.7 * var(--u));
  padding: calc(0.95 * var(--u)) calc(1.25 * var(--u));
  border-radius: calc(1.4 * var(--u));
  background: #fffdf6;
  border: calc(0.28 * var(--u)) solid #0c234a;
  box-shadow: 0 calc(0.44 * var(--u)) 0 #0c234a, 0 calc(1.1 * var(--u)) calc(1.8 * var(--u)) rgba(12, 35, 74, 0.14);
}

.jb-bubble::before {
  content: '';
  position: absolute;
  left: calc(-0.95 * var(--u));
  top: 50%;
  transform: translateY(-50%);
  width: 0;
  height: 0;
  border-top: calc(0.7 * var(--u)) solid transparent;
  border-bottom: calc(0.7 * var(--u)) solid transparent;
  border-right: calc(0.95 * var(--u)) solid #0c234a;
}

.jb-bubble::after {
  content: '';
  position: absolute;
  left: calc(-0.56 * var(--u));
  top: 50%;
  transform: translateY(-50%);
  width: 0;
  height: 0;
  border-top: calc(0.5 * var(--u)) solid transparent;
  border-bottom: calc(0.5 * var(--u)) solid transparent;
  border-right: calc(0.68 * var(--u)) solid #fffdf6;
}

.jb-bubble-text {
  font-size: calc(1.48 * var(--u));
  font-weight: 900;
  line-height: 1.15;
  color: #0c234a;
  text-align: left;
}

.jb-bubble-check {
  width: calc(2.4 * var(--u));
  height: calc(2.4 * var(--u));
  flex-shrink: 0;
  border-radius: 50%;
  background: #16a34a;
  border: calc(0.22 * var(--u)) solid #0c234a;
  box-shadow: 0 calc(0.2 * var(--u)) 0 #0c234a;
  color: #ffffff;
  font-size: calc(1.3 * var(--u));
  font-weight: 900;
  display: grid;
  place-items: center;
  animation: jbCheckPop 0.75s cubic-bezier(0.22, 1, 0.36, 1) var(--check-delay, 900ms) both;
}

.jb-survey-stamp {
  position: absolute;
  right: calc(-3.4 * var(--u));
  top: calc(-1.8 * var(--u));
  z-index: 4;
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: calc(0.52 * var(--u)) calc(1.1 * var(--u));
  border-radius: calc(1.15 * var(--u));
  background: #facc15;
  border: calc(0.28 * var(--u)) solid #0c234a;
  box-shadow: 0 calc(0.38 * var(--u)) 0 #0c234a;
  color: #0c234a;
  transform: rotate(8deg);
  animation: jbStickerSlam 0.9s cubic-bezier(0.22, 1, 0.36, 1) 2.85s both;
}

.jb-survey-stamp span {
  font-size: calc(1.7 * var(--u));
  font-weight: 900;
  line-height: 0.98;
  letter-spacing: 0.06em;
}

.jb-survey-stamp small {
  font-size: calc(0.76 * var(--u));
  font-weight: 900;
  letter-spacing: 0.08em;
}

/* ==================== BEAT 2: QUESTIONS SENT TO MOBILE PHONES ==================== */
.jb-stage-device {
  padding-top: calc(0.35 * var(--u));
}

.jb-device-flow {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: calc(2 * var(--u));
}

.jb-dev-source {
  width: calc(15 * var(--u));
  padding: calc(1.35 * var(--u)) calc(1.4 * var(--u));
  border-radius: calc(1.65 * var(--u));
  background: #fffdf6;
  border: calc(0.3 * var(--u)) solid #0c234a;
  box-shadow: 0 calc(0.55 * var(--u)) 0 #0c234a, 0 calc(1.3 * var(--u)) calc(2.1 * var(--u)) rgba(12, 35, 74, 0.16);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: calc(0.65 * var(--u));
  --arc: 0;
  --tilt: -3deg;
  animation: jbCardPop 0.95s cubic-bezier(0.22, 1, 0.36, 1) 180ms both;
}

.jb-dev-qmark {
  width: calc(6.2 * var(--u));
  height: calc(6.2 * var(--u));
  border-radius: 50%;
  background: #ff3b8d;
  border: calc(0.28 * var(--u)) solid #0c234a;
  box-shadow: 0 calc(0.3 * var(--u)) 0 #0c234a;
  color: #ffffff;
  font-size: calc(3.6 * var(--u));
  font-weight: 900;
  display: grid;
  place-items: center;
}

.jb-dev-source small {
  font-size: calc(1.04 * var(--u));
  font-weight: 900;
  letter-spacing: 0.08em;
  color: #0c234a;
  white-space: nowrap;
}

.jb-dev-lane {
  position: relative;
  width: calc(16.5 * var(--u));
  height: calc(7 * var(--u));
  display: flex;
  align-items: center;
  justify-content: center;
}

.jb-dev-dots {
  display: flex;
  align-items: center;
  gap: calc(1.55 * var(--u));
}

.jb-dev-dots span {
  width: calc(1.15 * var(--u));
  height: calc(1.15 * var(--u));
  border-radius: 50%;
  background: #00b4ff;
  border: calc(0.2 * var(--u)) solid #0c234a;
  opacity: 0.25;
  animation: jbDotPulse 1.4s ease-in-out infinite;
}

.jb-dev-dots span:nth-child(2) { animation-delay: 180ms; }
.jb-dev-dots span:nth-child(3) { animation-delay: 360ms; }
.jb-dev-dots span:nth-child(4) { animation-delay: 540ms; }

.jb-dev-packet {
  position: absolute;
  left: calc(-1.2 * var(--u));
  width: calc(5.2 * var(--u));
  height: calc(5.2 * var(--u));
  border-radius: calc(1.25 * var(--u));
  background: #ffe14d;
  border: calc(0.28 * var(--u)) solid #0c234a;
  box-shadow: 0 calc(0.38 * var(--u)) 0 #0c234a;
  display: grid;
  place-items: center;
  font-size: calc(2.55 * var(--u));
  animation: jbFlyPacket 1.1s cubic-bezier(0.22, 1, 0.36, 1) 950ms both;
}

.jb-dev-phones {
  position: relative;
  width: calc(21.5 * var(--u));
  height: calc(23.5 * var(--u));
  display: flex;
  align-items: center;
  justify-content: center;
}

.jb-dev-phone {
  position: absolute;
  border-radius: calc(2.4 * var(--u));
  background: #0c234a;
  padding: calc(0.75 * var(--u));
  border: calc(0.26 * var(--u)) solid #081734;
}

.jb-dev-phone.is-back {
  width: calc(12.2 * var(--u));
  height: calc(20.4 * var(--u));
  right: calc(0.4 * var(--u));
  top: calc(1.3 * var(--u));
  opacity: 0.9;
  box-shadow: 0 calc(0.48 * var(--u)) 0 rgba(8, 23, 52, 0.78);
  --arc: 0;
  --tilt: 9deg;
  animation: jbCardPop 0.95s cubic-bezier(0.22, 1, 0.36, 1) 280ms both;
}

.jb-dev-phone.is-front {
  width: calc(14 * var(--u));
  height: calc(23.4 * var(--u));
  left: calc(1.2 * var(--u));
  top: 0;
  box-shadow: 0 calc(0.58 * var(--u)) 0 #081734, 0 calc(1.4 * var(--u)) calc(2.4 * var(--u)) rgba(12, 35, 74, 0.24);
  --arc: 0;
  --tilt: -3deg;
  animation:
    jbCardPop 0.95s cubic-bezier(0.22, 1, 0.36, 1) 460ms both,
    jbPhoneBuzz 0.75s ease-in-out 2050ms;
}

.jb-dev-notch {
  width: calc(4.2 * var(--u));
  height: calc(0.52 * var(--u));
  border-radius: 999px;
  background: #1e3a6d;
  margin: 0 auto calc(0.5 * var(--u));
}

.jb-dev-screen {
  width: 100%;
  height: calc(100% - 1.05 * var(--u));
  border-radius: calc(1.7 * var(--u));
  background: linear-gradient(180deg, #1b4b9c 0%, #0f2c66 100%);
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: calc(0.9 * var(--u));
  overflow: hidden;
}

.jb-dev-phone.is-back .jb-dev-screen {
  height: 100%;
  background: linear-gradient(180deg, #173d82 0%, #0b224f 100%);
}

.jb-dev-ping {
  font-size: calc(3.8 * var(--u));
  font-weight: 900;
  color: rgba(255, 225, 77, 0.5);
}

.jb-dev-notif {
  width: 100%;
  padding: calc(1.05 * var(--u)) calc(0.7 * var(--u));
  border-radius: calc(1.3 * var(--u));
  background: #ffe14d;
  border: calc(0.24 * var(--u)) solid #0c234a;
  box-shadow: 0 calc(0.34 * var(--u)) 0 #0c234a;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: calc(0.48 * var(--u));
  color: #0c234a;
  animation: jbNotifPop 0.85s cubic-bezier(0.22, 1, 0.36, 1) 2050ms both;
}

.jb-dev-notif-tag {
  font-size: calc(0.84 * var(--u));
  font-weight: 900;
  letter-spacing: 0.06em;
  background: #ff3b8d;
  color: #ffffff;
  padding: calc(0.22 * var(--u)) calc(0.6 * var(--u));
  border-radius: 999px;
  border: calc(0.15 * var(--u)) solid #0c234a;
}

.jb-dev-notif-q {
  font-size: calc(3.1 * var(--u));
  line-height: 1;
}

.jb-dev-notif-sub {
  font-size: calc(1.24 * var(--u));
  font-weight: 900;
  letter-spacing: 0.04em;
}

.jb-dev-wave {
  position: absolute;
  inset: calc(-0.45 * var(--u));
  border-radius: calc(2.8 * var(--u));
  border: calc(0.28 * var(--u)) solid #00b4ff;
  pointer-events: none;
  opacity: 0;
}

.jb-dev-wave.w1 {
  animation: jbSignalWave 1.5s ease-out 2050ms infinite;
}

.jb-dev-wave.w2 {
  animation: jbSignalWave 1.5s ease-out 2550ms infinite;
}

/* ==================== BEAT 1 FALLBACK: 4 QUESTION DOSSIER CARDS ==================== */
.jb-stage-cards {
  padding-top: calc(0.6 * var(--u));
}

.jb-cards-fan {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: calc(1.65 * var(--u));
}

.jb-qcard {
  position: relative;
  width: calc(11.4 * var(--u));
  height: calc(15 * var(--u));
  border-radius: calc(1.35 * var(--u));
  background: linear-gradient(180deg, #fffdf6 0%, #f4e4c1 100%);
  border: calc(0.3 * var(--u)) solid #0c234a;
  box-shadow: 0 calc(0.55 * var(--u)) 0 #0c234a, 0 calc(1.3 * var(--u)) calc(2 * var(--u)) rgba(12, 35, 74, 0.18);
  padding: calc(0.85 * var(--u));
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: space-between;
  overflow: hidden;
  animation: jbCardPop 0.55s cubic-bezier(0.34, 1.56, 0.64, 1) var(--delay, 0ms) both,
             jbCardFloat 3.2s ease-in-out calc(var(--delay, 0ms) + 550ms) infinite;
}

.jb-qcard.is-card-1 { --tilt: -5deg; --tab: #ff3b8d; }
.jb-qcard.is-card-2 { --tilt: -1.6deg; --tab: #2563eb; --arc: -0.65; }
.jb-qcard.is-card-3 { --tilt: 1.6deg; --tab: #f59e0b; --arc: -0.65; }
.jb-qcard.is-card-4 { --tilt: 5deg; --tab: #10b981; }

.jb-qcard-top {
  width: 100%;
  padding: calc(0.3 * var(--u)) 0;
  border-radius: calc(0.58 * var(--u));
  background: var(--tab, #ff3b8d);
  color: #ffffff;
  font-size: calc(1 * var(--u));
  font-weight: 900;
  letter-spacing: 0.1em;
  text-align: center;
  border: calc(0.16 * var(--u)) solid #0c234a;
}

.jb-qcard-num {
  font-size: calc(5.7 * var(--u));
  font-weight: 900;
  line-height: 0.9;
  color: #0c234a;
}

.jb-qcard-lines {
  width: 78%;
  display: flex;
  flex-direction: column;
  gap: calc(0.36 * var(--u));
}

.jb-qcard-lines span {
  display: block;
  height: calc(0.4 * var(--u));
  border-radius: 999px;
  background: rgba(12, 35, 74, 0.18);
}

.jb-qcard-lines span:last-child {
  width: 65%;
  margin: 0 auto;
}

.jb-qcard-mark {
  position: absolute;
  right: calc(0.55 * var(--u));
  bottom: calc(0.2 * var(--u));
  font-size: calc(2.1 * var(--u));
  font-weight: 900;
  color: rgba(12, 35, 74, 0.14);
}

.jb-burst-sticker {
  position: absolute;
  right: calc(-4.8 * var(--u));
  top: calc(-1.8 * var(--u));
  z-index: 4;
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: calc(0.6 * var(--u)) calc(1.25 * var(--u));
  border-radius: calc(1.2 * var(--u));
  background: #facc15;
  border: calc(0.28 * var(--u)) solid #0c234a;
  box-shadow: 0 calc(0.4 * var(--u)) 0 #0c234a;
  color: #0c234a;
  transform: rotate(9deg);
  animation: jbStickerSlam 0.45s cubic-bezier(0.34, 1.56, 0.64, 1) 0.56s both;
}

.jb-burst-sticker span {
  font-size: calc(2.55 * var(--u));
  font-weight: 900;
  line-height: 0.95;
}

.jb-burst-sticker small {
  font-size: calc(0.86 * var(--u));
  font-weight: 900;
  letter-spacing: 0.08em;
}

/* ==================== BEAT 2: BIG SIMPLE CARTOON PHONE SLIDER ==================== */
.jb-stage-phone {
  position: relative;
}

.jb-phone-halo {
  position: absolute;
  width: calc(30 * var(--u));
  height: calc(35 * var(--u));
  border-radius: 50%;
  background: radial-gradient(circle, rgba(56, 189, 248, 0.36) 0%, rgba(255, 59, 141, 0.14) 55%, transparent 75%);
  transition: transform 0.35s ease, background 0.35s ease;
}

.jb-phone-halo.is-sent {
  transform: scale(1.16);
  background: radial-gradient(circle, rgba(16, 185, 129, 0.36) 0%, rgba(250, 204, 21, 0.28) 55%, transparent 75%);
}

.jb-phone {
  position: relative;
  width: calc(18.6 * var(--u));
  height: calc(31.8 * var(--u));
  padding: calc(0.95 * var(--u)) calc(0.85 * var(--u)) calc(0.85 * var(--u));
  border-radius: calc(2.9 * var(--u));
  background: #0c234a;
  border: calc(0.32 * var(--u)) solid #061530;
  box-shadow:
    calc(0.75 * var(--u)) calc(0.9 * var(--u)) 0 #2563eb,
    0 calc(1.8 * var(--u)) calc(3 * var(--u)) rgba(12, 35, 74, 0.24);
  display: flex;
  flex-direction: column;
  transform: rotate(-2.5deg);
  transition: transform 0.35s cubic-bezier(0.22, 1, 0.36, 1);
  animation: jbPhonePop 1.05s cubic-bezier(0.22, 1, 0.36, 1) both;
}

.jb-phone.is-submitted {
  transform: rotate(1deg) scale(1.03);
}

.jb-phone-speaker {
  width: calc(4.8 * var(--u));
  height: calc(0.42 * var(--u));
  margin: 0 auto calc(0.65 * var(--u));
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.32);
  flex: 0 0 auto;
}

.jb-phone-screen {
  flex: 1;
  min-height: 0;
  border-radius: calc(2.1 * var(--u));
  background: linear-gradient(180deg, #ffffff 0%, #eaf3ff 100%);
  padding: calc(1.5 * var(--u)) calc(1.35 * var(--u));
  display: flex;
  flex-direction: column;
  justify-content: space-evenly;
}

.jb-phone-readout {
  text-align: center;
}

.jb-phone-pct {
  display: inline-block;
  font-size: calc(6.8 * var(--u));
  font-weight: 900;
  line-height: 0.9;
  letter-spacing: -0.04em;
  color: #0c234a;
  font-variant-numeric: tabular-nums;
}

.jb-phone-pct small {
  font-size: calc(3.1 * var(--u));
  color: #ff3b8d;
  margin-left: calc(0.16 * var(--u));
}

.jb-phone-track-wrap {
  padding: calc(0.4 * var(--u)) 0;
}

.jb-phone-track {
  position: relative;
  height: calc(1.75 * var(--u));
  border-radius: 999px;
  background: #d4e3f4;
  border: calc(0.26 * var(--u)) solid #0c234a;
}

.jb-phone-fill {
  height: 100%;
  border-radius: 999px;
  background: linear-gradient(90deg, #10b981 0%, #38bdf8 55%, #ff3b8d 100%);
}

.jb-phone-thumb {
  position: absolute;
  top: 50%;
  width: calc(3.6 * var(--u));
  height: calc(3.6 * var(--u));
  transform: translate(-50%, -50%);
  border-radius: 50%;
  background: #facc15;
  border: calc(0.32 * var(--u)) solid #0c234a;
  box-shadow: 0 calc(0.26 * var(--u)) 0 #0c234a;
}

.jb-phone-scale {
  display: flex;
  justify-content: space-between;
  margin-top: calc(0.75 * var(--u));
  font-size: calc(1.32 * var(--u));
  font-weight: 900;
  color: #4f6a89;
}

.jb-phone-btn {
  position: relative;
  width: 100%;
  padding: calc(0.96 * var(--u)) 0;
  border-radius: calc(1.15 * var(--u));
  background: #ff3b8d;
  border: calc(0.26 * var(--u)) solid #0c234a;
  box-shadow: 0 calc(0.38 * var(--u)) 0 #0c234a;
  color: #ffffff;
  font-size: calc(1.48 * var(--u));
  font-weight: 900;
  letter-spacing: 0.08em;
  text-align: center;
  transition: transform 0.12s ease, background 0.2s ease, box-shadow 0.12s ease;
}

.jb-phone-btn.is-pressing {
  transform: translateY(calc(0.24 * var(--u))) scale(0.95);
  box-shadow: 0 calc(0.08 * var(--u)) 0 #0c234a;
}

.jb-phone-btn.is-done {
  background: #10b981;
}

.jb-tap-ring {
  position: absolute;
  left: 50%;
  top: 50%;
  width: calc(2.4 * var(--u));
  height: calc(2.4 * var(--u));
  border-radius: 50%;
  border: calc(0.26 * var(--u)) solid #facc15;
  transform: translate(-50%, -50%);
  animation: jbTapRing 0.35s ease-out forwards;
}

.jb-sparks {
  position: absolute;
  inset: 0;
  pointer-events: none;
}

.jb-spark {
  position: absolute;
  left: 50%;
  top: 50%;
  font-size: calc(2.1 * var(--u));
  font-weight: 900;
  color: #ff3b8d;
  text-shadow: 0 2px 0 #0c234a;
}

.jb-spark.s1 { color: #facc15; animation: jbSpark1 0.55s ease-out forwards; }
.jb-spark.s2 { color: #38bdf8; animation: jbSpark2 0.55s ease-out forwards; }
.jb-spark.s3 { color: #ff3b8d; animation: jbSpark3 0.55s ease-out forwards; }
.jb-spark.s4 { color: #10b981; font-size: calc(1.6 * var(--u)); animation: jbSpark4 0.55s ease-out forwards; }

/* ==================== BEAT 3: BULLSEYE SCORING METER ==================== */
.jb-stage-scoring {
  padding-top: calc(0.8 * var(--u));
}

.jb-meter-wrap {
  position: relative;
  width: calc(62 * var(--u));
  padding-top: calc(10.4 * var(--u));
}

.jb-meter-bar {
  position: relative;
  height: calc(2.7 * var(--u));
  border-radius: 999px;
  background: #e6eff9;
  border: calc(0.32 * var(--u)) solid #0c234a;
  box-shadow: 0 calc(0.45 * var(--u)) 0 #0c234a;
  overflow: hidden;
}

.jb-meter-zone {
  position: absolute;
  left: 55%;
  width: 24%;
  top: 0;
  bottom: 0;
  background: linear-gradient(90deg, rgba(16, 185, 129, 0.25), rgba(16, 185, 129, 0.85), rgba(16, 185, 129, 0.25));
  animation: jbZoneGlow 0.85s ease-out 0.6s both;
}

.jb-meter-ticks {
  position: relative;
  z-index: 1;
  height: 100%;
  display: flex;
  justify-content: space-between;
  padding: 0 2%;
}

.jb-meter-ticks span {
  width: calc(0.22 * var(--u));
  height: 100%;
  background: rgba(12, 35, 74, 0.16);
}

.jb-meter-labels {
  display: flex;
  justify-content: space-between;
  margin-top: calc(0.68 * var(--u));
  font-size: calc(1.32 * var(--u));
  font-weight: 900;
  color: #4f6a89;
}

.jb-truth-flag {
  position: absolute;
  left: 70%;
  top: calc(6.0 * var(--u));
  transform: translateX(-50%);
  display: flex;
  flex-direction: column;
  align-items: center;
  z-index: 3;
  animation: jbPinDrop 0.9s cubic-bezier(0.22, 1, 0.36, 1) 0.95s both;
}

.jb-truth-flag span {
  padding: calc(0.32 * var(--u)) calc(1.05 * var(--u));
  border-radius: 999px;
  background: #10b981;
  border: calc(0.25 * var(--u)) solid #0c234a;
  box-shadow: 0 calc(0.28 * var(--u)) 0 #0c234a;
  color: #ffffff;
  font-size: calc(1.16 * var(--u));
  font-weight: 900;
  letter-spacing: 0.08em;
  white-space: nowrap;
}

.jb-truth-flag i {
  width: calc(0.32 * var(--u));
  height: calc(1.8 * var(--u));
  background: #0c234a;
}

.jb-pin {
  position: absolute;
  top: calc(9.8 * var(--u));
  transform: translateX(-50%);
  z-index: 4;
  padding: calc(0.35 * var(--u)) calc(0.95 * var(--u));
  border-radius: calc(0.85 * var(--u));
  border: calc(0.25 * var(--u)) solid #0c234a;
  box-shadow: 0 calc(0.3 * var(--u)) 0 #0c234a;
  font-size: calc(1.32 * var(--u));
  font-weight: 900;
  line-height: 1;
}

.jb-pin.is-far-pin {
  left: 20%;
  background: #cbd8e8;
  color: #0c234a;
  animation: jbPinDrop 0.85s cubic-bezier(0.22, 1, 0.36, 1) 1.7s both;
}

.jb-pin.is-close-pin {
  left: 64%;
  background: #ff3b8d;
  color: #ffffff;
  animation: jbPinDrop 0.85s cubic-bezier(0.22, 1, 0.36, 1) 2.75s both;
}

.jb-score-pop {
  position: absolute;
  display: flex;
  flex-direction: column;
  align-items: center;
  transform: translateX(-50%);
  z-index: 5;
}

.jb-score-pop.is-far {
  left: 20%;
  top: calc(5.0 * var(--u));
  padding: calc(0.34 * var(--u)) calc(0.88 * var(--u));
  border-radius: 999px;
  background: #ffffff;
  border: calc(0.24 * var(--u)) solid #647d9c;
  color: #5b7390;
  font-size: calc(1.32 * var(--u));
  font-weight: 900;
  animation: jbScorePop 0.75s cubic-bezier(0.22, 1, 0.36, 1) 2.2s both;
}

.jb-score-pop.is-bullseye {
  left: 64%;
  top: calc(-0.2 * var(--u));
  padding: calc(0.55 * var(--u)) calc(1.4 * var(--u));
  border-radius: calc(1.2 * var(--u));
  background: #facc15;
  border: calc(0.3 * var(--u)) solid #0c234a;
  box-shadow: 0 calc(0.42 * var(--u)) 0 #0c234a;
  color: #0c234a;
  transform: translateX(-50%) rotate(-4deg);
  animation: jbBullseyeBurst 0.95s cubic-bezier(0.22, 1, 0.36, 1) 3.35s both;
}

.jb-score-pop.is-bullseye b {
  font-size: calc(2.65 * var(--u));
  font-weight: 900;
  line-height: 0.95;
}

.jb-score-pop.is-bullseye small {
  font-size: calc(0.95 * var(--u));
  font-weight: 900;
  letter-spacing: 0.1em;
  color: #be185d;
}

/* ==================== FALLBACK OTHER ROUNDS ==================== */
.jb-stage-ab {
  gap: calc(1.4 * var(--u));
}

.jb-ab-card {
  padding: calc(1.2 * var(--u)) calc(2.2 * var(--u));
  border-radius: calc(1.1 * var(--u));
  border: calc(0.25 * var(--u)) solid #0c234a;
  box-shadow: 0 calc(0.38 * var(--u)) 0 #0c234a;
  font-size: calc(1.45 * var(--u));
  font-weight: 900;
  color: #ffffff;
}

.jb-ab-card.is-a { background: #2563eb; transform: rotate(-2deg); }
.jb-ab-card.is-b { background: #ff3b8d; transform: rotate(2deg); }

.jb-ab-vs {
  padding: calc(0.55 * var(--u)) calc(0.95 * var(--u));
  border-radius: 999px;
  background: #facc15;
  border: calc(0.22 * var(--u)) solid #0c234a;
  color: #0c234a;
  font-size: calc(1.2 * var(--u));
  font-weight: 900;
}

.jb-stage-order {
  gap: calc(0.8 * var(--u));
  flex-wrap: wrap;
}

.jb-ord {
  padding: calc(0.75 * var(--u)) calc(1.3 * var(--u));
  border-radius: calc(0.9 * var(--u));
  border: calc(0.22 * var(--u)) solid #0c234a;
  box-shadow: 0 calc(0.28 * var(--u)) 0 #0c234a;
  font-size: calc(1.15 * var(--u));
  font-weight: 900;
}

.jb-ord.is-1 { background: #ff3b8d; color: #fff; }
.jb-ord.is-2 { background: #facc15; color: #0c234a; }
.jb-ord.is-3 { background: #10b981; color: #fff; }
.jb-ord-arrow { font-size: calc(1.4 * var(--u)); font-weight: 900; color: #0c234a; }

.jb-crown-badge {
  padding: calc(1 * var(--u)) calc(2 * var(--u));
  border-radius: 999px;
  background: #facc15;
  border: calc(0.26 * var(--u)) solid #0c234a;
  box-shadow: 0 calc(0.36 * var(--u)) 0 #0c234a;
  font-size: calc(1.5 * var(--u));
  font-weight: 900;
  color: #0c234a;
}

/* ==================== TRANSITIONS & KEYFRAMES ==================== */
.stage-cloud-enter-active {
  transition: opacity 0.65s ease;
}
.stage-cloud-leave-active {
  transition: opacity 0.4s ease, transform 0.45s ease-in;
}
.stage-cloud-enter-from {
  opacity: 0;
}
.stage-cloud-leave-to {
  opacity: 0;
  transform: translateY(calc(-2.5 * var(--u))) scale(0.96);
}

.reel-beat-enter-active {
  transition: opacity 0.85s ease, transform 1s cubic-bezier(0.22, 1, 0.36, 1);
}
.reel-beat-leave-active {
  transition: opacity 0.38s ease, transform 0.42s ease-in;
}
.reel-beat-enter-from {
  opacity: 0;
  transform: translateY(calc(2.2 * var(--u))) scale(0.95);
}
.reel-beat-leave-to {
  opacity: 0;
  transform: translateY(calc(-1.4 * var(--u))) scale(0.96);
}

@keyframes jbHeaderSlam {
  0% { opacity: 0; transform: scale(0.68) rotate(-3deg); }
  70% { opacity: 1; transform: scale(1.03) rotate(0.8deg); }
  100% { opacity: 1; transform: scale(1) rotate(0deg); }
}

@keyframes jbCheckPop {
  0% { opacity: 0; transform: scale(0.2) rotate(-25deg); }
  70% { opacity: 1; transform: scale(1.18) rotate(6deg); }
  100% { opacity: 1; transform: scale(1) rotate(0deg); }
}

@keyframes jbDotPulse {
  0%, 100% { opacity: 0.25; transform: scale(0.9); }
  50% { opacity: 1; transform: scale(1.2); }
}

@keyframes jbFlyPacket {
  0% { opacity: 0; transform: translateX(calc(-2 * var(--u))) scale(0.55) rotate(-14deg); }
  22% { opacity: 1; transform: translateX(0) scale(1.06) rotate(-6deg); }
  85% { opacity: 1; transform: translateX(calc(13.5 * var(--u))) scale(1) rotate(8deg); }
  100% { opacity: 0; transform: translateX(calc(17 * var(--u))) scale(0.45) rotate(16deg); }
}

@keyframes jbPhoneBuzz {
  0%, 100% { transform: scale(1) rotate(-3deg); }
  20% { transform: scale(1.05) rotate(-6deg); }
  45% { transform: scale(1.05) rotate(1.5deg); }
  70% { transform: scale(1.03) rotate(-4.5deg); }
}

@keyframes jbSignalWave {
  0% { opacity: 0.78; transform: scale(0.96); }
  100% { opacity: 0; transform: scale(1.24); }
}

@keyframes jbNotifPop {
  0% { opacity: 0; transform: translateY(calc(1.8 * var(--u))) scale(0.45) rotate(-5deg); }
  65% { opacity: 1; transform: translateY(calc(-0.3 * var(--u))) scale(1.06) rotate(2deg); }
  100% { opacity: 1; transform: translateY(0) scale(1) rotate(0deg); }
}

@keyframes jbCardPop {
  0% { opacity: 0; transform: translateY(calc(3.5 * var(--u))) scale(0.5) rotate(0deg); }
  70% { opacity: 1; transform: translateY(calc(var(--arc, 0) * var(--u))) scale(1.06) rotate(var(--tilt, 0deg)); }
  100% { opacity: 1; transform: translateY(calc(var(--arc, 0) * var(--u))) scale(1) rotate(var(--tilt, 0deg)); }
}

@keyframes jbCardFloat {
  0%, 100% { transform: translateY(calc(var(--arc, 0) * var(--u))) rotate(var(--tilt, 0deg)); }
  50% { transform: translateY(calc((var(--arc, 0) - 0.55) * var(--u))) rotate(var(--tilt, 0deg)); }
}

@keyframes jbStickerSlam {
  0% { opacity: 0; transform: scale(2.1) rotate(24deg); }
  100% { opacity: 1; transform: scale(1) rotate(9deg); }
}

@keyframes jbArrowNudge {
  0%, 100% { transform: translateX(0) rotate(-1deg); }
  50% { transform: translateX(calc(0.9 * var(--u))) rotate(1deg); }
}

@keyframes jbPhonePop {
  0% { opacity: 0; transform: translateY(calc(2.5 * var(--u))) scale(0.84) rotate(-7deg); }
  100% { opacity: 1; transform: translateY(0) scale(1) rotate(-2.5deg); }
}

@keyframes jbTapRing {
  0% { opacity: 1; transform: translate(-50%, -50%) scale(0.4); }
  100% { opacity: 0; transform: translate(-50%, -50%) scale(2.1); }
}

@keyframes jbSpark1 {
  0% { opacity: 1; transform: translate(calc(-7 * var(--u)), calc(-8 * var(--u))) scale(0.5); }
  100% { opacity: 0; transform: translate(calc(-14 * var(--u)), calc(-16 * var(--u))) scale(1.3) rotate(-25deg); }
}
@keyframes jbSpark2 {
  0% { opacity: 1; transform: translate(calc(7 * var(--u)), calc(-8 * var(--u))) scale(0.5); }
  100% { opacity: 0; transform: translate(calc(14 * var(--u)), calc(-15 * var(--u))) scale(1.3) rotate(20deg); }
}
@keyframes jbSpark3 {
  0% { opacity: 1; transform: translate(calc(-7 * var(--u)), calc(8 * var(--u))) scale(0.5); }
  100% { opacity: 0; transform: translate(calc(-14 * var(--u)), calc(13 * var(--u))) scale(1.25); }
}
@keyframes jbSpark4 {
  0% { opacity: 1; transform: translate(calc(7 * var(--u)), calc(8 * var(--u))) scale(0.5); }
  100% { opacity: 0; transform: translate(calc(14.5 * var(--u)), calc(12.5 * var(--u))) scale(1.35); }
}

@keyframes jbZoneGlow {
  from { opacity: 0; }
  to { opacity: 1; }
}

@keyframes jbPinDrop {
  0% { opacity: 0; transform: translateX(-50%) translateY(calc(-2.4 * var(--u))) scale(0.6); }
  100% { opacity: 1; transform: translateX(-50%) translateY(0) scale(1); }
}

@keyframes jbScorePop {
  0% { opacity: 0; transform: translateX(-50%) translateY(calc(1.2 * var(--u))) scale(0.5); }
  100% { opacity: 1; transform: translateX(-50%) translateY(0) scale(1); }
}

@keyframes jbBullseyeBurst {
  0% { opacity: 0; transform: translateX(-50%) translateY(calc(2.2 * var(--u))) scale(0.35) rotate(8deg); }
  70% { opacity: 1; transform: translateX(-50%) translateY(calc(-0.3 * var(--u))) scale(1.12) rotate(-5deg); }
  100% { opacity: 1; transform: translateX(-50%) translateY(0) scale(1) rotate(-4deg); }
}
</style>

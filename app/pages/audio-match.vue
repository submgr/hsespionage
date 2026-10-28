<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import {
  LEGACY_POOLS,
  MATCH_BEATS,
  MATCH_CHAPTERS,
  MUSIC_SRC,
  MUSIC_VOLUME,
  type EndingMode,
  type MusicBed,
  type TimelineBeat,
} from '~/utils/audioMatchTimeline'
import {
  synthAllReady,
  synthApplause,
  synthFanfare,
  synthPercentageReveal,
  synthPlayerJoin,
  synthPointsPop,
  synthQuestionAppear,
  synthSuspenseBuildup,
  synthTimerUrgent,
  synthGameStart,
} from '~/utils/soundSynthesizer'

definePageMeta({ layout: false })

const BED_SRC = '/audio/music/transition-take4.mp3'
const BED_SECONDS = 12

interface VoiceOption {
  id: string
  slot: string
  src: string
  seconds: number
}

const voices: VoiceOption[] = [
  { id: 'q-choice', slot: 'question_choice', src: '/audio/voice/studio/question_choice/v_mur6hzfe.mp3', seconds: 2.16 },
  { id: 'all-in', slot: 'all_in', src: '/audio/voice/studio/all_in/v_mur6vdfz.mp3', seconds: 2.24 },
  { id: 'q-general', slot: 'question_general', src: '/audio/voice/studio/question_general/v_mur6o2xu.mp3', seconds: 2.72 },
  { id: 'hurry', slot: 'timer_hurry', src: '/audio/voice/studio/timer_hurry/v_mur6tq5p.mp3', seconds: 4.08 },
  { id: 'round1', slot: 'round1_intro', src: '/audio/voice/studio/round1_intro/v_mur5owrl.mp3', seconds: 19.04 },
]

const voiceId = ref(voices[0].id)
const narrationAt = ref(10)
const bedVolume = ref(0.4)
const voiceVolume = ref(1)
const bedPlaying = ref(false)
const playhead = ref(0)
const voiceOn = ref(false)
const bed = ref<HTMLAudioElement | null>(null)
const bedVoice = ref<HTMLAudioElement | null>(null)
let bedRaf = 0
let bedVoiceStarted = false

const selected = computed(() => voices.find((item) => item.id === voiceId.value) || voices[0])
const voiceEnd = computed(() => narrationAt.value + selected.value.seconds)
const overrun = computed(() => Math.max(0, voiceEnd.value - BED_SECONDS))
const windowSeconds = computed(() => Math.max(0, BED_SECONDS - narrationAt.value))

const pools = ref<Record<string, string[]>>({})
const durations = reactive<Record<string, number>>({})
const variantByBeat = reactive<Record<string, number>>({})
const slotByBeat = reactive<Record<string, string>>({})
const endingMode = ref<EndingMode>('timer')
const skipWaits = ref(true)
const activeId = ref('')
const matchPlaying = ref(false)
const nowPlaying = ref('')

const lobbyMusic = ref<HTMLAudioElement | null>(null)
const intenseMusic = ref<HTMLAudioElement | null>(null)
let runToken = 0
let duckTimer = 0
const pendingTimers: number[] = []

const seenSlots: Record<string, number> = {}
for (const item of MATCH_BEATS) {
  if (!item.slot) continue
  slotByBeat[item.id] = item.slot
  const count = seenSlots[item.slot] || 0
  variantByBeat[item.id] = count
  seenSlots[item.slot] = count + 1
}

const chapters = computed(() => {
  return MATCH_CHAPTERS.map((chapter) => ({
    chapter,
    beats: MATCH_BEATS.filter((item) => item.chapter === chapter),
  }))
})

function resolveFile(file: string) {
  return file.startsWith('/') ? file : `/audio/voice/${file}`
}

function beatSlot(beat: TimelineBeat) {
  return slotByBeat[beat.id] || beat.slot || ''
}

function poolFor(slot: string) {
  return pools.value[slot] || []
}

function variantIndex(beat: TimelineBeat) {
  const pool = poolFor(beatSlot(beat))
  const raw = variantByBeat[beat.id] || 0
  if (!pool.length) return 0
  return ((raw % pool.length) + pool.length) % pool.length
}

function fileFor(beat: TimelineBeat) {
  const pool = poolFor(beatSlot(beat))
  return pool[variantIndex(beat)] || ''
}

function shiftVariant(beat: TimelineBeat, delta: number) {
  const pool = poolFor(beatSlot(beat))
  if (pool.length < 2) return
  variantByBeat[beat.id] = variantIndex(beat) + delta
}

function included(beat: TimelineBeat) {
  if (beat.aside) return false
  if (beat.ending && beat.ending !== endingMode.value) return false
  if (skipWaits.value && beat.gapMs && !beat.slot && !beat.sting) return false
  return true
}

function chapterId(chapter: string) {
  return chapter.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
}

async function loadPools() {
  let manifest: Record<string, { extra?: string[] }> = {}
  try {
    const response = await fetch('/audio/voice/studio/manifest.json', { cache: 'no-store' })
    if (response.ok) manifest = await response.json()
  } catch {
    manifest = {}
  }
  const next: Record<string, string[]> = {}
  for (const [slot, legacy] of Object.entries(LEGACY_POOLS)) {
    const extra = manifest[slot]?.extra?.filter((file) => typeof file === 'string' && file.startsWith('/audio/'))
    next[slot] = extra && extra.length ? extra : legacy.map(resolveFile)
  }
  pools.value = next
  const unique = new Set<string>()
  for (const files of Object.values(next)) files.forEach((file) => unique.add(file))
  for (const src of unique) {
    const probe = new Audio()
    probe.preload = 'metadata'
    probe.src = src
    probe.addEventListener('loadedmetadata', () => {
      if (Number.isFinite(probe.duration)) durations[src] = probe.duration
    }, { once: true })
  }
}

function stopBed() {
  if (bedRaf) cancelAnimationFrame(bedRaf)
  bedRaf = 0
  bed.value?.pause()
  bedVoice.value?.pause()
  bedPlaying.value = false
  voiceOn.value = false
  bedVoiceStarted = false
}

function stopMusic() {
  lobbyMusic.value?.pause()
  intenseMusic.value?.pause()
  if (duckTimer) window.clearTimeout(duckTimer)
  duckTimer = 0
}

function stopMatch() {
  runToken += 1
  matchPlaying.value = false
  activeId.value = ''
  nowPlaying.value = ''
  while (pendingTimers.length) {
    const timer = pendingTimers.pop()
    if (timer) window.clearTimeout(timer)
  }
  stopMusic()
}

function musicEl(bedId: Exclude<MusicBed, 'off'>) {
  return bedId === 'lobby' ? lobbyMusic.value : intenseMusic.value
}

function setMusic(bedId: MusicBed) {
  if (bedId === 'off') {
    stopMusic()
    return
  }
  const next = musicEl(bedId)
  const other = bedId === 'lobby' ? intenseMusic.value : lobbyMusic.value
  if (!next) return
  other?.pause()
  if (other) other.currentTime = 0
  next.volume = MUSIC_VOLUME[bedId]
  if (next.paused) next.play().catch(() => {})
}

function duck(ms: number, bedId: MusicBed) {
  if (bedId === 'off') return
  const el = musicEl(bedId)
  if (!el) return
  el.volume = 0.1
  if (duckTimer) window.clearTimeout(duckTimer)
  duckTimer = window.setTimeout(() => {
    if (el) el.volume = MUSIC_VOLUME[bedId]
  }, ms)
}

function later(ms: number, fn: () => void) {
  const token = runToken
  const timer = window.setTimeout(() => {
    const index = pendingTimers.indexOf(timer)
    if (index >= 0) pendingTimers.splice(index, 1)
    if (token !== runToken) return
    fn()
  }, ms)
  pendingTimers.push(timer)
}

function playSting(beat: TimelineBeat) {
  switch (beat.sting) {
    case 'join':
      synthPlayerJoin(0.3)
      break
    case 'game-start':
      synthGameStart(0.54)
      break
    case 'question':
      synthQuestionAppear(0.48)
      break
    case 'reveal':
      synthSuspenseBuildup(0.42)
      later(1500, () => synthPercentageReveal(0.72))
      break
    case 'reveal-drop':
      synthSuspenseBuildup(0.42)
      later(1500, () => {
        const drop = new Audio('/audio/sfx/reveal-drop-take3.mp3')
        drop.volume = 0.9
        drop.play().catch(() => {})
      })
      break
    case 'points':
      synthPointsPop('good', 0.45)
      later(1600, () => synthApplause(0.3))
      break
    case 'applause':
      synthApplause(0.36)
      break
    case 'fanfare':
      synthFanfare(0.32)
      break
    case 'hurry':
      synthTimerUrgent(0.25)
      break
    case 'all-ready':
      synthAllReady(0.28)
      break
    default:
      break
  }
}

function playFile(src: string, volume = 1) {
  return new Promise<void>((resolve) => {
    if (!src) {
      resolve()
      return
    }
    const audio = new Audio(src)
    audio.volume = volume
    nowPlaying.value = src
    let settled = false
    let stall = 0
    let watchStop = 0
    const finish = () => {
      if (settled) return
      settled = true
      if (stall) window.clearTimeout(stall)
      if (watchStop) window.clearInterval(watchStop)
      resolve()
    }
    audio.addEventListener('ended', finish, { once: true })
    audio.addEventListener('error', finish, { once: true })
    stall = window.setTimeout(finish, 90000)
    audio.addEventListener('loadedmetadata', () => {
      if (Number.isFinite(audio.duration)) durations[src] = audio.duration
      if (stall) window.clearTimeout(stall)
      stall = window.setTimeout(() => {
        audio.pause()
        finish()
      }, Math.round((audio.duration || 15) * 1000) + 4000)
    }, { once: true })
    const token = runToken
    watchStop = window.setInterval(() => {
      if (token !== runToken) {
        audio.pause()
        finish()
      }
    }, 80)
    audio.play().catch(finish)
  })
}

function wait(ms: number, token: number) {
  return new Promise<void>((resolve) => {
    const timer = window.setTimeout(resolve, ms)
    const watchStop = window.setInterval(() => {
      if (token !== runToken) {
        window.clearTimeout(timer)
        window.clearInterval(watchStop)
        resolve()
      }
    }, 80)
  })
}

async function runBeat(beat: TimelineBeat, token: number, honorGap = false) {
  activeId.value = beat.id
  await nextTick()
  document.getElementById(`beat-${beat.id}`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  if (token !== runToken) return
  if (beat.cueSrc && !beat.cueOverBed) {
    lobbyMusic.value?.pause()
    intenseMusic.value?.pause()
  } else {
    setMusic(beat.music)
    if (beat.duckMs) duck(beat.duckMs, beat.music)
  }
  playSting(beat)
  const src = fileFor(beat)
  const voice = src ? playFile(src) : Promise.resolve()
  const cue = beat.cueSrc ? playFile(beat.cueSrc, 0.9) : Promise.resolve()
  const holdGap = Boolean(beat.gapMs && (honorGap || !skipWaits.value))
  const parts = holdGap ? [voice, cue, wait(beat.gapMs || 0, token)] : [voice, cue]
  await Promise.all(parts)
  if (token !== runToken) return
  if (beat.sting === 'points' && (honorGap || !skipWaits.value)) await wait(1600, token)
}

async function playMatch(startId?: string, onlyOne = false) {
  stopBed()
  stopMatch()
  const token = runToken
  matchPlaying.value = true
  const startAt = startId ? MATCH_BEATS.findIndex((item) => item.id === startId) : 0
  const queue = MATCH_BEATS.slice(Math.max(0, startAt)).filter((item) => onlyOne ? item.id === startId : included(item))
  try {
    for (const beat of queue) {
      if (token !== runToken) return
      await runBeat(beat, token, onlyOne)
    }
  } finally {
    if (token === runToken) {
      matchPlaying.value = false
      activeId.value = ''
      nowPlaying.value = ''
      stopMusic()
    }
  }
}

function stopBedRaf() {
  if (bedRaf) cancelAnimationFrame(bedRaf)
  bedRaf = 0
}

function tickBed() {
  const bedEl = bed.value
  const voiceEl = bedVoice.value
  if (!bedEl) return
  playhead.value = bedEl.currentTime
  if (!bedVoiceStarted && bedEl.currentTime >= narrationAt.value - 0.03) {
    bedVoiceStarted = true
    voiceOn.value = true
    if (voiceEl) {
      const into = Math.max(0, bedEl.currentTime - narrationAt.value)
      if (into < (voiceEl.duration || selected.value.seconds)) {
        voiceEl.currentTime = into
        voiceEl.play().catch(() => {})
      }
    }
  }
  if (voiceEl && bedVoiceStarted && voiceEl.ended) voiceOn.value = false
  if (!bedEl.paused && !bedEl.ended) bedRaf = requestAnimationFrame(tickBed)
  else {
    bedPlaying.value = false
    stopBedRaf()
  }
}

async function playMix() {
  const bedEl = bed.value
  const voiceEl = bedVoice.value
  if (!bedEl || !voiceEl) return
  stopMatch()
  bedEl.pause()
  voiceEl.pause()
  bedVoiceStarted = false
  voiceOn.value = false
  bedEl.currentTime = 0
  voiceEl.currentTime = 0
  bedEl.volume = bedVolume.value
  voiceEl.volume = voiceVolume.value
  playhead.value = 0
  bedPlaying.value = true
  await bedEl.play()
  stopBedRaf()
  bedRaf = requestAnimationFrame(tickBed)
}

function onSeek(event: Event) {
  const bedEl = bed.value
  const voiceEl = bedVoice.value
  if (!bedEl || !voiceEl) return
  const next = Number((event.target as HTMLInputElement).value)
  bedEl.currentTime = next
  playhead.value = next
  if (next >= narrationAt.value) {
    const into = next - narrationAt.value
    bedVoiceStarted = true
    if (into < (voiceEl.duration || selected.value.seconds)) {
      voiceEl.currentTime = into
      voiceOn.value = true
      if (bedPlaying.value) voiceEl.play().catch(() => {})
    } else {
      voiceEl.pause()
      voiceOn.value = false
    }
  } else {
    voiceEl.pause()
    voiceEl.currentTime = 0
    bedVoiceStarted = false
    voiceOn.value = false
  }
}

watch(bedVolume, (value) => {
  if (bed.value) bed.value.volume = value
})
watch(voiceVolume, (value) => {
  if (bedVoice.value) bedVoice.value.volume = value
})
watch(voiceId, () => {
  bedVoiceStarted = false
  voiceOn.value = false
  if (bedVoice.value) {
    bedVoice.value.pause()
    bedVoice.value.currentTime = 0
  }
})

onMounted(loadPools)
onBeforeUnmount(() => {
  stopBed()
  stopMatch()
})

function takeLabel(beat: TimelineBeat) {
  const pool = poolFor(beatSlot(beat))
  const index = variantIndex(beat)
  const src = pool[index]
  if (!src) return 'no take'
  const seconds = durations[src]
  const length = seconds ? ` · ${seconds.toFixed(1)}s` : ''
  return `${index + 1} / ${pool.length}${length}`
}

function musicLabel(bedId: MusicBed) {
  if (bedId === 'lobby') return 'Lobby bed'
  if (bedId === 'intense') return 'Question bed'
  return 'No bed'
}
</script>

<template>
  <div class="min-h-screen bg-[#0a0515] text-white">
    <div class="mx-auto max-w-3xl px-5 py-8">
      <p class="text-xs font-black uppercase tracking-[0.2em] text-yellow-300">Audio match</p>
      <h1 class="mt-2 text-3xl font-black leading-tight">Host timeline</h1>
      <p class="mt-3 text-sm leading-relaxed text-white/70">
        One pass through the match the way the host hears it. Each line with more than one take can be switched.
        Nothing here changes the game.
      </p>

      <section class="mt-6 rounded-2xl border border-white/10 bg-white/5 p-4">
        <div class="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 class="text-sm font-black uppercase tracking-wider text-fuchsia-300">Transition take 4</h2>
            <p class="mt-1 max-w-xl text-xs leading-relaxed text-white/60">
              Pickup finishes at 9s. Narration now starts at {{ narrationAt.toFixed(1) }}s, one second later, over the groove before the hit.
              Window is {{ windowSeconds.toFixed(1) }}s.
            </p>
          </div>
          <button
            class="rounded-full bg-fuchsia-400 px-4 py-2 text-sm font-black text-black"
            @click="bedPlaying ? stopBed() : playMix()"
          >
            {{ bedPlaying ? 'Stop bed' : 'Play bed' }}
          </button>
        </div>
        <input
          class="mt-3 w-full accent-yellow-300"
          type="range"
          min="0"
          :max="BED_SECONDS"
          step="0.01"
          :value="playhead"
          aria-label="Transition playhead"
          @input="onSeek"
        >
        <div class="mt-3 grid gap-3 sm:grid-cols-3">
          <label class="text-xs font-bold text-white/60">
            Narration {{ narrationAt.toFixed(1) }}s
            <input v-model.number="narrationAt" class="mt-2 w-full accent-emerald-300" type="range" min="0" :max="BED_SECONDS" step="0.1">
          </label>
          <label class="text-xs font-bold text-white/60">
            Host line
            <select v-model="voiceId" class="mt-2 w-full rounded-lg bg-black/50 px-2 py-1.5 text-sm font-bold text-white">
              <option v-for="item in voices" :key="item.id" :value="item.id">
                {{ item.slot }} · {{ item.seconds.toFixed(2) }}s
              </option>
            </select>
          </label>
          <div class="flex items-end">
            <span
              class="rounded-full border px-3 py-1.5 text-xs font-bold"
              :class="overrun > 0.05 ? 'border-red-400/60 text-red-300' : 'border-emerald-400/40 text-emerald-300'"
            >
              {{ overrun > 0.05 ? `Runs ${overrun.toFixed(1)}s past the hit` : 'Ends inside the bed' }}
            </span>
          </div>
        </div>
      </section>

      <div class="mt-8 flex flex-wrap items-center gap-2">
        <button
          class="rounded-full bg-yellow-400 px-5 py-2 text-sm font-black text-black"
          @click="matchPlaying ? stopMatch() : playMatch()"
        >
          {{ matchPlaying ? 'Stop match' : 'Play match' }}
        </button>
        <label class="flex items-center gap-2 rounded-full border border-white/15 px-3 py-2 text-xs font-bold text-white/80">
          <input v-model="skipWaits" type="checkbox" class="accent-yellow-300">
          Skip silent waits
        </label>
        <label class="flex items-center gap-2 rounded-full border border-white/15 px-3 py-2 text-xs font-bold text-white/80">
          Question ends by
          <select v-model="endingMode" class="bg-transparent font-black text-white">
            <option value="timer">timer</option>
            <option value="all-in">everyone answering</option>
          </select>
        </label>
      </div>
      <div class="mt-3 flex flex-wrap gap-2">
        <a
          v-for="chapter in MATCH_CHAPTERS"
          :key="chapter"
          :href="`#chapter-${chapterId(chapter)}`"
          class="rounded-full bg-white/10 px-3 py-1 text-[11px] font-bold text-white/80"
        >
          {{ chapter }}
        </a>
      </div>
      <p v-if="nowPlaying" class="mt-3 truncate font-mono text-[11px] text-white/40">{{ nowPlaying }}</p>

      <div class="mt-6 space-y-8">
        <section v-for="group in chapters" :id="`chapter-${chapterId(group.chapter)}`" :key="group.chapter">
          <h2 class="text-xs font-black uppercase tracking-[0.18em] text-white/40">{{ group.chapter }}</h2>
          <div class="mt-2 space-y-2">
            <article
              v-for="beat in group.beats"
              :id="`beat-${beat.id}`"
              :key="beat.id"
              class="rounded-2xl border px-3 py-3"
              :class="activeId === beat.id ? 'border-yellow-300 bg-yellow-300/10' : included(beat) ? 'border-white/10 bg-white/5' : 'border-white/5 bg-black/20 opacity-60'"
            >
              <div class="flex flex-wrap items-start justify-between gap-3">
                <div class="min-w-0 flex-1">
                  <div class="flex flex-wrap items-center gap-2">
                    <h3 class="text-sm font-black">{{ beat.title }}</h3>
                    <span class="rounded-full bg-black/40 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-white/50">
                      {{ musicLabel(beat.music) }}
                    </span>
                    <span v-if="beat.aside" class="rounded-full bg-white/10 px-2 py-0.5 text-[10px] font-bold text-white/50">not played</span>
                    <span v-else-if="!included(beat)" class="rounded-full bg-white/10 px-2 py-0.5 text-[10px] font-bold text-white/50">skipped in this pass</span>
                  </div>
                  <p class="mt-1 text-xs leading-relaxed text-white/55">{{ beat.detail }}</p>
                </div>
                <div class="flex gap-1">
                  <button class="rounded-full bg-white/10 px-3 py-1.5 text-[11px] font-black" @click="playMatch(beat.id, true)">Play</button>
                  <button class="rounded-full bg-white/10 px-3 py-1.5 text-[11px] font-black" @click="playMatch(beat.id)">From here</button>
                </div>
              </div>

              <div v-if="beat.slot" class="mt-3 flex flex-wrap items-center gap-2">
                <select
                  v-if="beat.slotChoices"
                  v-model="slotByBeat[beat.id]"
                  class="rounded-lg bg-black/50 px-2 py-1.5 text-xs font-bold"
                  @change="variantByBeat[beat.id] = 0"
                >
                  <option v-for="choice in beat.slotChoices" :key="choice.id" :value="choice.id">{{ choice.label }}</option>
                </select>
                <span v-else class="font-mono text-[11px] text-white/40">{{ beatSlot(beat) }}</span>
                <button
                  class="h-7 w-7 rounded-full bg-white/10 text-sm font-black disabled:opacity-30"
                  :disabled="poolFor(beatSlot(beat)).length < 2"
                  @click="shiftVariant(beat, -1)"
                >
                  ‹
                </button>
                <select
                  class="rounded-lg bg-black/50 px-2 py-1.5 text-xs font-bold"
                  :value="variantIndex(beat)"
                  @change="variantByBeat[beat.id] = Number(($event.target as HTMLSelectElement).value)"
                >
                  <option v-for="(src, index) in poolFor(beatSlot(beat))" :key="src" :value="index">
                    {{ index + 1 }} / {{ poolFor(beatSlot(beat)).length }}{{ durations[src] ? ` · ${durations[src].toFixed(1)}s` : '' }}
                  </option>
                </select>
                <button
                  class="h-7 w-7 rounded-full bg-white/10 text-sm font-black disabled:opacity-30"
                  :disabled="poolFor(beatSlot(beat)).length < 2"
                  @click="shiftVariant(beat, 1)"
                >
                  ›
                </button>
                <span class="font-mono text-[11px] text-emerald-300/80">{{ takeLabel(beat) }}</span>
              </div>
            </article>
          </div>
        </section>
      </div>
    </div>

    <audio ref="bed" :src="BED_SRC" preload="auto" />
    <audio ref="bedVoice" :src="selected.src" preload="auto" />
    <audio ref="lobbyMusic" :src="MUSIC_SRC.lobby" loop preload="auto" />
    <audio ref="intenseMusic" :src="MUSIC_SRC.intense" loop preload="auto" />
  </div>
</template>
